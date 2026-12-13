import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import fs from 'fs/promises';
import path from 'path';
import { config } from '../config/index.js';
import { fileExists, isPathInScope, resolveInsideRoot, writeFileTransactional } from '../utils/fileUtil.js';
import { createChildLogger } from '../logger/index.js';
import { changeSetService } from '../services/changeSetService.js';
import { changeSetContext } from '../services/changeSetContext.js';
import { getWorkspaceSession } from '../services/workspaceContext.js';
import { WorkspaceWriteMode } from '../enums/workspaceEnum.js';
import { FileChangeStatus } from '../enums/reviewEnum.js';
import { IGNORED_DIRS } from '../services/projectIndexer.js';

const log = createChildLogger('fileTools');

/** Active workspace root: the selected folder-agent session, else the global workspace. */
function getWorkspaceRoot(): string {
  return getWorkspaceSession()?.rootDir ?? config.workspace.path;
}

/** True when the active session applies writes directly to the folder (no staging). */
function isDirectApply(): boolean {
  return getWorkspaceSession()?.writeMode === WorkspaceWriteMode.DIRECT;
}

// Paths come from the LLM — resolveInsideRoot throws if one escapes the workspace root
const getFullPath = (relativePath: string) => resolveInsideRoot(getWorkspaceRoot(), relativePath);

/** Error raised when a mutating tool runs outside both a changeset and a folder-agent session. */
const NO_WRITE_CONTEXT = 'No active changeset or folder-agent session — refusing to modify files without review.';

/** Enforces allowed write scope fences when defined. */
function assertAllowedScope(relativePath: string, changeSetId?: string): void {
  const sessionScope = getWorkspaceSession()?.allowedWriteScope;
  const changeSetScope = changeSetId ? changeSetService.getAllowedWriteScope(changeSetId) : undefined;
  const activeScope = sessionScope ?? changeSetScope;

  if (activeScope && activeScope.length > 0 && !isPathInScope(relativePath, activeScope)) {
    log.warn('Blocked file mutation outside allowed write scope', {
      source: 'fileTools#assertAllowedScope',
      relativePath,
      activeScope,
    });
    throw new Error(
      `Refused: "${relativePath}" is outside the declared allowed_write_scope [${activeScope.join(', ')}]. Amend task contract before editing.`
    );
  }
}

// ── Bounded Read Tracker (Step 1.10) ───────────────────────────────────────────
// Maps workspace+changeset+normalizedPath -> Set of 1-based line numbers read this run.
// Capped at 500 entries (TS10: Map delete path / cap) to avoid leaks across concurrent folders.
const MAX_TRACKER_ENTRIES = 500;
const readLinesTracker = new Map<string, Set<number>>();

function normalizeRelPath(relativePath: string): string {
  return path.posix.normalize(relativePath.replace(/\\/g, '/')).replace(/^\.\//, '');
}

function trackerKey(relativePath: string): string {
  const scopeRoot = getWorkspaceRoot();
  const csScope = changeSetContext.getStore() ?? 'direct';
  return `${scopeRoot}::${csScope}::${normalizeRelPath(relativePath)}`;
}

export function resetReadTracker(): void {
  readLinesTracker.clear();
}

function recordReadLines(relativePath: string, start: number, end: number, _totalLines: number): void {
  const key = trackerKey(relativePath);
  let readLines = readLinesTracker.get(key);
  if (!readLines) {
    if (readLinesTracker.size >= MAX_TRACKER_ENTRIES) {
      const firstKey = readLinesTracker.keys().next().value;
      if (firstKey) readLinesTracker.delete(firstKey);
    }
    readLines = new Set();
    readLinesTracker.set(key, readLines);
  }
  for (let i = start; i <= end; i++) {
    readLines.add(i);
  }
}

function isFileFullyRead(relativePath: string, totalLines: number): boolean {
  const set = readLinesTracker.get(trackerKey(relativePath));
  if (!set) return false;
  return set.size >= totalLines;
}

function invalidateReadTracker(relativePath: string): void {
  readLinesTracker.delete(trackerKey(relativePath));
}

/** Glob matching without external dependencies */
function matchesGlob(relPath: string, globPattern: string): boolean {
  const normalizedPath = normalizeRelPath(relPath);
  const normalizedGlob = normalizeRelPath(globPattern);
  if (!normalizedGlob.includes('/')) {
    const base = path.basename(normalizedPath);
    const escaped = normalizedGlob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`).test(base);
  }
  const escaped = normalizedGlob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '§§SLASH§§')
    .replace(/\*\*/g, '§§ANY§§')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/§§SLASH§§/g, '(?:.*/)?')
    .replace(/§§ANY§§/g, '.*');
  return new RegExp(`^${escaped}$`).test(normalizedPath);
}

export const readFileTool = tool(
  async ({ relativePath, startLine, endLine }) => {
    log.info('Tool executed: Read File', { source: 'fileTools#readFileTool', relativePath, startLine, endLine });

    // Within a changeset, staged edits are the current state — return them so
    // multi-iteration loops see their own uncommitted writes, not stale disk.
    const changeSetId = changeSetContext.getStore();
    let content: string;

    if (changeSetId) {
      const staged = changeSetService.getStagedContent(changeSetId, relativePath);
      if (staged !== undefined) {
        log.debug('Returning staged content for file', { source: 'fileTools#readFileTool', relativePath });
        content = staged;
      } else {
        const fullPath = getFullPath(relativePath);
        if (!await fileExists(fullPath)) {
          log.warn('File not found in tool execution', { source: 'fileTools#readFileTool', relativePath });
          throw new Error(`File not found: ${relativePath}`);
        }
        content = await fs.readFile(fullPath, 'utf-8');
      }
    } else {
      const fullPath = getFullPath(relativePath);
      if (!await fileExists(fullPath)) {
        log.warn('File not found in tool execution', { source: 'fileTools#readFileTool', relativePath });
        throw new Error(`File not found: ${relativePath}`);
      }
      content = await fs.readFile(fullPath, 'utf-8');
    }

    const lines = content.split(/\r?\n/);
    const totalLines = lines.length;
    const PAGE_SIZE = 250;
    const start = Math.max(1, startLine ?? 1);
    let end = endLine !== undefined ? Math.min(totalLines, endLine) : Math.min(totalLines, start + PAGE_SIZE - 1);
    if (end - start + 1 > PAGE_SIZE) {
      end = start + PAGE_SIZE - 1;
    }

    if (start > totalLines) {
      return `[File has ${totalLines} lines. Requested startLine ${start} exceeds file length.]`;
    }

    recordReadLines(relativePath, start, end, totalLines);

    const numbered = lines
      .slice(start - 1, end)
      .map((line, idx) => `${start + idx} | ${line}`)
      .join('\n');

    if (end < totalLines) {
      return `${numbered}\n\n[showing lines ${start}–${end} of ${totalLines} — call again with startLine=${end + 1}]`;
    }

    return numbered;
  },
  {
    name: 'read_file',
    description: 'Read the contents of a file in the workspace with line numbers. Pages at 250 lines; pass startLine/endLine for targeted ranges.',
    schema: z.object({
      relativePath: z.string().describe('The relative path to the file in the workspace'),
      startLine: z.number().int().min(1).optional().describe('Optional 1-based start line to read progressively'),
      endLine: z.number().int().min(1).optional().describe('Optional 1-based end line to read progressively'),
    }),
  }
);

export const editFileTool = tool(
  async ({ relativePath, oldText, newText }) => {
    const changeSetId = changeSetContext.getStore();
    log.info('Tool executed: Edit File', { source: 'fileTools#editFileTool', relativePath, changeSetId });

    assertAllowedScope(relativePath, changeSetId);

    if (!oldText) {
      throw new Error('oldText must not be empty.');
    }

    const fullPath = getFullPath(relativePath);

    // Read current content
    let currentContent: string;
    let originalContent = '';
    // A file already staged as ADDED stays ADDED after further edits
    let stagedStatus = FileChangeStatus.MODIFIED;

    if (isDirectApply()) {
      if (!await fileExists(fullPath)) {
        throw new Error(`File not found: ${relativePath}`);
      }
      currentContent = await fs.readFile(fullPath, 'utf-8');
    } else {
      if (!changeSetId) throw new Error(NO_WRITE_CONTEXT);
      const changeSet = changeSetService.getChangeSet(changeSetId);
      const normPath = normalizeRelPath(relativePath);
      const existingStaged = changeSet?.files.find((f) => normalizeRelPath(f.filePath) === normPath);
      if (existingStaged) {
        stagedStatus = existingStaged.status;
        originalContent = existingStaged.originalContent;
        currentContent = existingStaged.proposedContent;
      } else {
        if (!await fileExists(fullPath)) {
          throw new Error(`File not found: ${relativePath}`);
        }
        originalContent = await fs.readFile(fullPath, 'utf-8');
        currentContent = originalContent;
      }
    }

    // Count exact occurrences of oldText
    let occurrences = 0;
    let pos = 0;
    while ((pos = currentContent.indexOf(oldText, pos)) !== -1) {
      occurrences++;
      pos += oldText.length;
    }

    if (occurrences === 0) {
      throw new Error(`"oldText" not found in ${relativePath}`);
    }
    if (occurrences > 1) {
      throw new Error(
        `"oldText" found ${occurrences} times in ${relativePath} — must match exactly once. Add more surrounding context to disambiguate.`
      );
    }

    const index = currentContent.indexOf(oldText);
    const updatedContent = currentContent.slice(0, index) + newText + currentContent.slice(index + oldText.length);

    if (isDirectApply()) {
      await getWorkspaceSession()?.onSnapshot?.(relativePath, fullPath);
      await writeFileTransactional(fullPath, updatedContent);
      invalidateReadTracker(relativePath);
      log.debug('File edited directly (folder-agent) via tool', { source: 'fileTools#editFileTool', relativePath });
      return `Edited ${relativePath}`;
    }

    if (!changeSetId) throw new Error(NO_WRITE_CONTEXT);
    await changeSetService.addFileChange(changeSetId, relativePath, originalContent, updatedContent, stagedStatus);
    invalidateReadTracker(relativePath);
    log.debug('File edit staged successfully', { source: 'fileTools#editFileTool', relativePath });
    return `Staged edit to ${relativePath} — awaiting user review.`;
  },
  {
    name: 'edit_file',
    description:
      'Make a surgical edit to an existing file by replacing an exact, unique occurrence of oldText with newText. ' +
      'Fails if oldText is not found or matches more than once.',
    schema: z.object({
      relativePath: z.string().describe('The relative path to the file in the workspace'),
      oldText: z.string().describe('The exact existing text snippet to replace (must match uniquely)'),
      newText: z.string().describe('The replacement text'),
    }),
  }
);

export const writeFileTool = tool(
  async ({ relativePath, content }) => {
    const changeSetId = changeSetContext.getStore();
    log.info('Tool executed: Write File', { source: 'fileTools#writeFileTool', relativePath, length: content.length, changeSetId });
    
    // Scope fencing assertion
    assertAllowedScope(relativePath, changeSetId);

    const fullPath = getFullPath(relativePath);

    // Large file overwrite guard (Step 1.10): refuse to overwrite an existing file over 100 lines
    // unless it was fully read in this run.
    let existingContent: string | null = null;
    if (isDirectApply()) {
      if (await fileExists(fullPath)) {
        existingContent = await fs.readFile(fullPath, 'utf-8');
      }
    } else if (changeSetId) {
      const staged = changeSetService.getStagedContent(changeSetId, relativePath);
      if (staged !== undefined) {
        existingContent = staged;
      } else if (await fileExists(fullPath)) {
        existingContent = await fs.readFile(fullPath, 'utf-8');
      }
    }

    if (existingContent !== null) {
      const lineCount = existingContent.split(/\r?\n/).length;
      if (lineCount > 100 && !isFileFullyRead(relativePath, lineCount)) {
        throw new Error(
          `Refusing to overwrite "${relativePath}" (${lineCount} lines) with write_file because it has not been fully read in this run. Use edit_file for targeted edits, or read the full file first.`
        );
      }
    }

    // Folder-agent direct-apply: write transactionally into the user's selected folder.
    if (isDirectApply()) {
      await getWorkspaceSession()?.onSnapshot?.(relativePath, fullPath);
      await writeFileTransactional(fullPath, content);
      invalidateReadTracker(relativePath);
      log.debug('File written directly (folder-agent) via tool', { source: 'fileTools#writeFileTool', relativePath });
      return `Wrote ${relativePath}`;
    }

    // Everywhere else writes are staged for human review — there is no bypass.
    if (!changeSetId) throw new Error(NO_WRITE_CONTEXT);

    const exists = await fileExists(fullPath);
    let originalContent = '';
    if (exists) {
      originalContent = await fs.readFile(fullPath, 'utf-8');
    }
    const status = exists ? FileChangeStatus.MODIFIED : FileChangeStatus.ADDED;

    await changeSetService.addFileChange(changeSetId, relativePath, originalContent, content, status);
    invalidateReadTracker(relativePath);
    log.debug('File change staged successfully', { source: 'fileTools#writeFileTool', relativePath });
    return `Staged change to ${relativePath} — awaiting user review.`;
  },
  {
    name: 'write_file',
    description: 'Create a new file or rewrite an existing file with its complete new contents. Changes are staged for user review unless running as the folder agent.',
    schema: z.object({
      relativePath: z.string().describe('The relative path to the file in the workspace'),
      content: z.string().describe('The full content to write to the file'),
    }),
  }
);

export const deleteFileTool = tool(
  async ({ relativePath }) => {
    const changeSetId = changeSetContext.getStore();
    log.info('Tool executed: Delete File', { source: 'fileTools#deleteFileTool', relativePath, changeSetId });
    
    // Scope fencing assertion
    assertAllowedScope(relativePath, changeSetId);

    const fullPath = getFullPath(relativePath);

    if (!await fileExists(fullPath)) {
      throw new Error(`File not found: ${relativePath}`);
    }

    // Folder-agent direct-apply: delete straight from the selected folder (snapshotted first).
    if (isDirectApply()) {
      await getWorkspaceSession()?.onSnapshot?.(relativePath, fullPath);
      await fs.unlink(fullPath);
      invalidateReadTracker(relativePath);
      log.debug('File deleted directly (folder-agent) via tool', { source: 'fileTools#deleteFileTool', relativePath });
      return `Deleted ${relativePath}`;
    }

    if (!changeSetId) throw new Error(NO_WRITE_CONTEXT);

    const originalContent = await fs.readFile(fullPath, 'utf-8');
    await changeSetService.addFileChange(changeSetId, relativePath, originalContent, '', FileChangeStatus.DELETED);
    invalidateReadTracker(relativePath);
    log.debug('File deletion staged successfully', { source: 'fileTools#deleteFileTool', relativePath });
    return `Staged deletion of ${relativePath} — awaiting user review.`;
  },
  {
    name: 'delete_file',
    description: 'Delete a file. Deletions are staged for user review unless running as the folder agent.',
    schema: z.object({
      relativePath: z.string().describe('The relative path to the file in the workspace'),
    }),
  }
);

export const listDirectoryTool = tool(
  async ({ relativePath }) => {
    const dirRel = (relativePath || '.').replace(/\\/g, '/');
    log.info('Tool executed: List Directory', { source: 'fileTools#listDirectoryTool', relativePath: dirRel });

    const fullPath = getFullPath(dirRel);
    const targetDirNorm = dirRel === '.' ? '' : dirRel.replace(/^\.\/?/, '').replace(/\/$/, '');

    const entriesMap = new Map<string, boolean>(); // name -> isDirectory

    if (await fileExists(fullPath)) {
      const diskEntries = await fs.readdir(fullPath, { withFileTypes: true });
      for (const entry of diskEntries) {
        entriesMap.set(entry.name, entry.isDirectory());
      }
    }

    // Staged files merge (Step 1.5)
    const changeSetId = changeSetContext.getStore();
    if (changeSetId) {
      const changeSet = changeSetService.getChangeSet(changeSetId);
      if (changeSet) {
        for (const f of changeSet.files) {
          const normalized = f.filePath.replace(/\\/g, '/').replace(/^\.\/?/, '');
          let childName: string | null = null;
          let isDir = false;

          if (targetDirNorm === '') {
            if (normalized.includes('/')) {
              childName = normalized.split('/')[0];
              isDir = true;
            } else {
              childName = normalized;
              isDir = false;
            }
          } else if (normalized.startsWith(targetDirNorm + '/')) {
            const remainder = normalized.slice(targetDirNorm.length + 1);
            if (remainder.includes('/')) {
              childName = remainder.split('/')[0];
              isDir = true;
            } else {
              childName = remainder;
              isDir = false;
            }
          }

          if (childName) {
            if (f.status === FileChangeStatus.DELETED && !isDir) {
              entriesMap.delete(childName);
            } else if (f.status === FileChangeStatus.ADDED || f.status === FileChangeStatus.MODIFIED) {
              if (!entriesMap.has(childName)) {
                entriesMap.set(childName, isDir);
              }
            }
          }
        }
      }
    }

    if (entriesMap.size === 0 && !await fileExists(fullPath)) {
      log.warn('Directory not found in tool execution', { source: 'fileTools#listDirectoryTool', relativePath: dirRel });
      throw new Error(`Directory not found: ${dirRel}`);
    }

    const MAX_ENTRIES = 200;
    const allEntries = Array.from(entriesMap.entries()).map(([name, isDirectory]) => ({
      name,
      isDirectory,
    }));

    // Sort: directories first, then alphabetical
    allEntries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));

    const totalCount = allEntries.length;
    const sliced = allEntries.slice(0, MAX_ENTRIES);
    let result = JSON.stringify(sliced, null, 2);
    if (totalCount > MAX_ENTRIES) {
      result += `\n[... ${totalCount - MAX_ENTRIES} more entries]`;
    }
    return result;
  },
  {
    name: 'list_directory',
    description: 'List contents of a directory in the workspace (including staged additions when a changeset is active), capped at 200 entries.',
    schema: z.object({
      relativePath: z.string().optional().describe('The relative path to the directory (leave empty for root)'),
    }),
  }
);

// shortcut: plain file walk, switch to ripgrep if a project passes ~20k files.
export const searchCodeTool = tool(
  async ({ pattern, glob: globPattern }) => {
    log.info('Tool executed: Search Code', { source: 'fileTools#searchCodeTool', pattern, glob: globPattern });
    const root = getWorkspaceRoot();
    const changeSetId = changeSetContext.getStore();

    let regex: RegExp;
    try {
      regex = new RegExp(pattern);
    } catch (err: unknown) {
      throw new Error(`Invalid search regex: ${err instanceof Error ? err.message : String(err)}`);
    }

    const matches: string[] = [];
    const MAX_MATCHES = 100;
    let totalMatchCount = 0;

    // Gather staged files if changeset is active
    const stagedContentMap = new Map<string, string>();
    const stagedDeleted = new Set<string>();
    if (changeSetId) {
      const changeSet = changeSetService.getChangeSet(changeSetId);
      if (changeSet) {
        for (const f of changeSet.files) {
          const normalized = f.filePath.replace(/\\/g, '/');
          if (f.status === FileChangeStatus.DELETED) {
            stagedDeleted.add(normalized);
          } else {
            stagedContentMap.set(normalized, f.proposedContent);
          }
        }
      }
    }

    const visitedRelPaths = new Set<string>();

    const checkFile = (relPath: string, content: string) => {
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (regex.test(line)) {
          totalMatchCount++;
          if (matches.length < MAX_MATCHES) {
            matches.push(`${relPath}:${i + 1}: ${line}`);
          }
        }
      }
    };

    const walk = async (dir: string): Promise<void> => {
      let entries: { name: string; isDirectory: () => boolean }[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) {
            continue;
          }
          await walk(path.join(dir, entry.name));
        } else {
          const fullFilePath = path.join(dir, entry.name);
          const relPath = path.relative(root, fullFilePath).replace(/\\/g, '/');
          visitedRelPaths.add(relPath);

          if (stagedDeleted.has(relPath)) continue;
          if (globPattern && !matchesGlob(relPath, globPattern)) continue;

          let content: string;
          const stagedContent = stagedContentMap.get(relPath);
          if (stagedContent !== undefined) {
            content = stagedContent;
          } else {
            try {
              content = await fs.readFile(fullFilePath, 'utf-8');
            } catch {
              continue; // binary or unreadable
            }
          }
          checkFile(relPath, content);
        }
      }
    };

    await walk(root);

    // Also check staged files that might be newly added and not yet on disk
    for (const [stagedPath, content] of stagedContentMap.entries()) {
      if (!visitedRelPaths.has(stagedPath)) {
        if (globPattern && !matchesGlob(stagedPath, globPattern)) continue;
        checkFile(stagedPath, content);
      }
    }

    if (totalMatchCount === 0) {
      return `No matches found for "${pattern}"`;
    }

    let output = matches.join('\n');
    if (totalMatchCount > MAX_MATCHES) {
      output += `\n[... ${totalMatchCount - MAX_MATCHES} more matches, narrow the pattern or glob]`;
    }
    return output;
  },
  {
    name: 'search_code',
    description:
      'Search for a regular expression pattern across codebase files (skipping build/dependency folders). ' +
      'Returns matches in "path:line: text" format, capped at 100.',
    schema: z.object({
      pattern: z.string().describe('Regular expression pattern to search for in files'),
      glob: z.string().optional().describe('Optional glob pattern or file extension to filter files (e.g. *.ts, src/**)'),
    }),
  }
);

// shortcut: plain file walk, switch to ripgrep if a project passes ~20k files.
export const findFilesTool = tool(
  async ({ glob: globPattern }) => {
    log.info('Tool executed: Find Files', { source: 'fileTools#findFilesTool', glob: globPattern });
    const root = getWorkspaceRoot();
    const changeSetId = changeSetContext.getStore();

    const MAX_FILES = 200;
    const matchedPaths: string[] = [];
    let totalMatchCount = 0;

    const stagedDeleted = new Set<string>();
    const stagedAdded = new Set<string>();
    if (changeSetId) {
      const changeSet = changeSetService.getChangeSet(changeSetId);
      if (changeSet) {
        for (const f of changeSet.files) {
          const normalized = f.filePath.replace(/\\/g, '/');
          if (f.status === FileChangeStatus.DELETED) {
            stagedDeleted.add(normalized);
          } else if (f.status === FileChangeStatus.ADDED) {
            stagedAdded.add(normalized);
          }
        }
      }
    }

    const visitedRelPaths = new Set<string>();

    const walk = async (dir: string): Promise<void> => {
      let entries: { name: string; isDirectory: () => boolean }[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) {
            continue;
          }
          await walk(path.join(dir, entry.name));
        } else {
          const fullFilePath = path.join(dir, entry.name);
          const relPath = path.relative(root, fullFilePath).replace(/\\/g, '/');
          visitedRelPaths.add(relPath);

          if (stagedDeleted.has(relPath)) continue;
          if (matchesGlob(relPath, globPattern)) {
            totalMatchCount++;
            if (matchedPaths.length < MAX_FILES) {
              matchedPaths.push(relPath);
            }
          }
        }
      }
    };

    await walk(root);

    // Also check staged added files not on disk
    for (const addedPath of stagedAdded) {
      if (!visitedRelPaths.has(addedPath)) {
        if (matchesGlob(addedPath, globPattern)) {
          totalMatchCount++;
          if (matchedPaths.length < MAX_FILES) {
            matchedPaths.push(addedPath);
          }
        }
      }
    }

    if (totalMatchCount === 0) {
      return `No files matching "${globPattern}"`;
    }

    let output = matchedPaths.join('\n');
    if (totalMatchCount > MAX_FILES) {
      output += `\n[... ${totalMatchCount - MAX_FILES} more entries]`;
    }
    return output;
  },
  {
    name: 'find_files',
    description: 'Find files matching a glob pattern in the workspace, capped at 200 paths.',
    schema: z.object({
      glob: z.string().describe('Glob pattern to match file paths against (e.g. **/*.ts, *.json, src/*)'),
    }),
  }
);

export const ALL_FILE_TOOLS = [
  readFileTool,
  editFileTool,
  writeFileTool,
  deleteFileTool,
  listDirectoryTool,
  searchCodeTool,
  findFilesTool,
];
