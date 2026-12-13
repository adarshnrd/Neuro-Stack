import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import {
  readFileTool,
  editFileTool,
  writeFileTool,
  listDirectoryTool,
  searchCodeTool,
  findFilesTool,
  resetReadTracker,
} from '../src/tools/fileTools.js';
import { workspaceContext } from '../src/services/workspaceContext.js';
import { changeSetService } from '../src/services/changeSetService.js';
import { changeSetContext } from '../src/services/changeSetContext.js';
import { WorkspaceWriteMode, PermissionMode } from '../src/enums/workspaceEnum.js';
import { FileChangeStatus } from '../src/enums/reviewEnum.js';

describe('Phase 1 File Tools', () => {
  const sandboxDir = path.resolve('workspace/test-phase1-sandbox');

  beforeEach(async () => {
    resetReadTracker();
    await fs.mkdir(sandboxDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(sandboxDir, { recursive: true, force: true }).catch(() => {});
    resetReadTracker();
  });

  const directSession = () => ({
    rootDir: sandboxDir,
    writeMode: WorkspaceWriteMode.DIRECT,
    permissionMode: PermissionMode.AUTO,
  });

  // ── Step 1.1 / "Done when" Test 1 ──────────────────────────────────────────
  it('reads a 2,000-line file, edits one line in the middle, leaving other 1,999 lines byte-identical', async () => {
    const totalLines = 2000;
    const lines = Array.from({ length: totalLines }, (_, i) => `line_${i + 1}: original_content_${i + 1}`);
    const filePath = 'large_2000_file.txt';
    const fullPath = path.join(sandboxDir, filePath);
    await fs.writeFile(fullPath, lines.join('\n'), 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      // Read target line range in the middle (e.g. line 1000)
      const readResult = await readFileTool.invoke({ relativePath: filePath, startLine: 1000, endLine: 1000 });
      expect(readResult).toContain('1000 | line_1000: original_content_1000');

      // Edit line 1000
      const editResult = await editFileTool.invoke({
        relativePath: filePath,
        oldText: 'line_1000: original_content_1000',
        newText: 'line_1000: MODIFIED_CONTENT_1000',
      });
      expect(editResult).toBe(`Edited ${filePath}`);
    });

    const modifiedContent = await fs.readFile(fullPath, 'utf-8');
    const modifiedLines = modifiedContent.split('\n');
    expect(modifiedLines.length).toBe(totalLines);
    expect(modifiedLines[999]).toBe('line_1000: MODIFIED_CONTENT_1000');

    // Verify all other 1,999 lines are byte-identical
    for (let i = 0; i < totalLines; i++) {
      if (i === 999) continue;
      expect(modifiedLines[i]).toBe(lines[i]);
    }
  });

  // ── Step 1.1 / "Done when" Test 2 ──────────────────────────────────────────
  it('edit_file with text that appears twice fails and says "found 2 times"', async () => {
    const filePath = 'duplicates.txt';
    const content = ['hello world', 'middle line', 'hello world'].join('\n');
    await fs.writeFile(path.join(sandboxDir, filePath), content, 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      await expect(
        editFileTool.invoke({
          relativePath: filePath,
          oldText: 'hello world',
          newText: 'hello galaxy',
        })
      ).rejects.toThrow(/found 2 times in duplicates\.txt — must match exactly once/);
    });
  });

  it('edit_file fails with clear error when oldText is not found', async () => {
    const filePath = 'simple.txt';
    await fs.writeFile(path.join(sandboxDir, filePath), 'const a = 1;', 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      await expect(
        editFileTool.invoke({
          relativePath: filePath,
          oldText: 'const b = 2;',
          newText: 'const c = 3;',
        })
      ).rejects.toThrow(/"oldText" not found in simple\.txt/);
    });
  });

  it('edit_file works in staged (changeset) mode', async () => {
    const filePath = 'staged.txt';
    await fs.writeFile(path.join(sandboxDir, filePath), 'initial content', 'utf-8');

    const stagedSession = {
      rootDir: sandboxDir,
      writeMode: WorkspaceWriteMode.CHANGESET,
      permissionMode: PermissionMode.AUTO,
    };

    const cs = await changeSetService.createChangeSet('test-session');
    await workspaceContext.run(stagedSession, async () => {
      await changeSetContext.run(cs.changeSetId, async () => {
        const result = await editFileTool.invoke({
          relativePath: filePath,
          oldText: 'initial content',
          newText: 'staged replacement',
        });
        expect(result).toContain('Staged edit to staged.txt');

        const staged = changeSetService.getStagedContent(cs.changeSetId, filePath);
        expect(staged).toBe('staged replacement');
      });
    });

    // Disk remains untouched in staged mode
    const diskContent = await fs.readFile(path.join(sandboxDir, filePath), 'utf-8');
    expect(diskContent).toBe('initial content');
  });

  // ── Step 1.2 / "Done when" Test 3 ──────────────────────────────────────────
  it('search_code finds a symbol in a fixture tree and skips node_modules', async () => {
    // Create nested directory structure with a node_modules folder
    const srcDir = path.join(sandboxDir, 'src');
    const nodeModulesDir = path.join(sandboxDir, 'node_modules', 'some-pkg');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(nodeModulesDir, { recursive: true });

    await fs.writeFile(path.join(srcDir, 'target.ts'), 'export const UNIQUE_TARGET_SYMBOL = 42;\nconst other = 1;', 'utf-8');
    await fs.writeFile(path.join(nodeModulesDir, 'ignored.ts'), 'export const UNIQUE_TARGET_SYMBOL = 999;', 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      const result = await searchCodeTool.invoke({ pattern: 'UNIQUE_TARGET_SYMBOL' });
      expect(result).toContain('src/target.ts:1: export const UNIQUE_TARGET_SYMBOL = 42;');
      expect(result).not.toContain('node_modules');
    });
  });

  it('search_code filters by glob and caps at 100 matches', async () => {
    const srcDir = path.join(sandboxDir, 'src');
    await fs.mkdir(srcDir, { recursive: true });

    // Create 110 lines matching
    const lines = Array.from({ length: 110 }, (_, i) => `match_item_${i}`);
    await fs.writeFile(path.join(srcDir, 'items.ts'), lines.join('\n'), 'utf-8');
    await fs.writeFile(path.join(srcDir, 'items.txt'), lines.join('\n'), 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      // With glob '*.ts'
      const result = await searchCodeTool.invoke({ pattern: 'match_item_', glob: '*.ts' });
      expect(result).toContain('src/items.ts:1: match_item_0');
      expect(result).not.toContain('src/items.txt');
      expect(result).toContain('[... 10 more matches, narrow the pattern or glob]');
    });
  });

  // ── Step 1.3: find_files ───────────────────────────────────────────────────
  it('find_files matches paths and skips ignored folders', async () => {
    const srcDir = path.join(sandboxDir, 'src', 'nested');
    const nodeModulesDir = path.join(sandboxDir, 'node_modules', 'foo');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(nodeModulesDir, { recursive: true });

    await fs.writeFile(path.join(srcDir, 'alpha.ts'), 'code', 'utf-8');
    await fs.writeFile(path.join(srcDir, 'beta.js'), 'code', 'utf-8');
    await fs.writeFile(path.join(nodeModulesDir, 'gamma.ts'), 'code', 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      const result = await findFilesTool.invoke({ glob: '**/*.ts' });
      expect(result).toContain('src/nested/alpha.ts');
      expect(result).not.toContain('beta.js');
      expect(result).not.toContain('node_modules');
    });
  });

  // ── Step 1.4: read_file paging and numbering ──────────────────────────────
  it('read_file pages at 250 lines with line numbers and continuation hint', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `item_${i + 1}`);
    const filePath = 'paging_test.txt';
    await fs.writeFile(path.join(sandboxDir, filePath), lines.join('\n'), 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      const result = await readFileTool.invoke({ relativePath: filePath });
      expect(result).toContain('1 | item_1');
      expect(result).toContain('250 | item_250');
      expect(result).not.toContain('251 | item_251');
      expect(result).toContain('[showing lines 1–250 of 300 — call again with startLine=251]');

      // Read next page
      const page2 = await readFileTool.invoke({ relativePath: filePath, startLine: 251 });
      expect(page2).toContain('251 | item_251');
      expect(page2).toContain('300 | item_300');
      expect(page2).not.toContain('[showing lines');
    });
  });

  // ── Step 1.5: list_directory with staged files ─────────────────────────────
  it('list_directory shows staged new files when a changeset is active', async () => {
    const cs = await changeSetService.createChangeSet('staged-list-test');

    await workspaceContext.run(directSession(), async () => {
      await changeSetContext.run(cs.changeSetId, async () => {
        // Stage a new file that does not exist on disk
        await changeSetService.addFileChange(cs.changeSetId, 'brand_new_staged.ts', '', 'const x = 1;', FileChangeStatus.ADDED);

        const listResult = await listDirectoryTool.invoke({ relativePath: '.' });
        const parsed = JSON.parse(listResult);
        expect(parsed.some((entry: { name: string }) => entry.name === 'brand_new_staged.ts')).toBe(true);
      });
    });
  });

  // ── Step 1.10: write_file large file overwrite refusal ────────────────────
  it('write_file refuses to overwrite a file > 100 lines unless fully read in this run', async () => {
    const lines = Array.from({ length: 150 }, (_, i) => `line_${i + 1}`);
    const filePath = 'large_file_to_overwrite.txt';
    await fs.writeFile(path.join(sandboxDir, filePath), lines.join('\n'), 'utf-8');

    await workspaceContext.run(directSession(), async () => {
      // Without reading first, write_file must throw
      await expect(
        writeFileTool.invoke({
          relativePath: filePath,
          content: 'overwritten content',
        })
      ).rejects.toThrow(/Refusing to overwrite "large_file_to_overwrite\.txt" \(150 lines\) with write_file because it has not been fully read/);

      // Now read the file completely
      await readFileTool.invoke({ relativePath: filePath, startLine: 1, endLine: 150 });

      // Overwrite should now succeed
      const writeResult = await writeFileTool.invoke({
        relativePath: filePath,
        content: 'overwritten content',
      });
      expect(writeResult).toBe(`Wrote ${filePath}`);
    });
  });

  it('isPathInScope blocks dot-dot traversal out of scoped directories', async () => {
    const { isPathInScope } = await import('../src/utils/fileUtil.js');
    expect(isPathInScope('src/../package.json', ['src/*'])).toBe(false);
    expect(isPathInScope('src/nested/../ok.ts', ['src/*'])).toBe(true);
    expect(isPathInScope('../outside.ts', ['src/*'])).toBe(false);
  });

  it('write_file large-file read tracker stays isolated per workspace root', async () => {
    const lines = Array.from({ length: 120 }, (_, i) => `line_${i + 1}`);
    const filePath = 'shared_name.txt';
    const otherWorkspace = `${sandboxDir}-other`;
    await fs.mkdir(otherWorkspace, { recursive: true });
    await fs.writeFile(path.join(sandboxDir, filePath), lines.join('\n'), 'utf-8');
    await fs.writeFile(path.join(otherWorkspace, filePath), lines.join('\n'), 'utf-8');

    try {
      await workspaceContext.run(directSession(), async () => {
        await readFileTool.invoke({ relativePath: filePath, startLine: 1, endLine: 120 });
      });

      // Reading in sandboxDir must NOT unlock overwriting the same relativePath in otherWorkspace
      await workspaceContext.run(
        { rootDir: otherWorkspace, writeMode: WorkspaceWriteMode.DIRECT, permissionMode: PermissionMode.AUTO },
        async () => {
          await expect(
            writeFileTool.invoke({ relativePath: filePath, content: 'overwrite' }),
          ).rejects.toThrow(/Refusing to overwrite/);
        },
      );
    } finally {
      await fs.rm(otherWorkspace, { recursive: true, force: true }).catch(() => {});
    }
  });
});
