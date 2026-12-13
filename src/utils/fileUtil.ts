import fs from 'fs/promises';
import path from 'path';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('fileUtil');

/**
 * Resolves a relative path against a root directory, guaranteeing the result
 * stays inside the root. Throws on traversal attempts (e.g. `../../etc/passwd`)
 * and on absolute paths. Use for any path that originates from user or LLM input.
 */
export function resolveInsideRoot(rootDir: string, relativePath: string): string {
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, relativePath);

  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    log.warn('Blocked path escaping root directory', { source: 'fileUtil#resolveInsideRoot', relativePath });
    throw new Error(`Path escapes the workspace: ${relativePath}`);
  }

  return resolved;
}

/**
 * Checks whether a relative path falls within an allowed scope whitelist.
 * Supports exact paths and wildcard/directory patterns (e.g., 'src/auth/*', 'src/services/').
 * If allowedScope is empty or undefined, all workspace paths are allowed.
 */
export function isPathInScope(relativePath: string, allowedScope?: string[]): boolean {
  if (!allowedScope || allowedScope.length === 0) return true;
  const normalizedTarget = path.posix.normalize(relativePath.replace(/\\/g, '/')).replace(/^\.\//, '');
  if (!normalizedTarget || normalizedTarget.startsWith('/') || normalizedTarget === '..' || normalizedTarget.startsWith('../')) {
    return false;
  }

  return allowedScope.some((pattern) => {
    const normalizedPattern = path.posix.normalize(pattern.replace(/\\/g, '/')).replace(/^\.\//, '');
    if (normalizedPattern === normalizedTarget) return true;
    if (normalizedPattern.endsWith('/*')) {
      const prefix = normalizedPattern.slice(0, -2);
      return normalizedTarget.startsWith(prefix ? `${prefix}/` : '');
    }
    if (normalizedPattern.endsWith('/')) {
      return normalizedTarget.startsWith(normalizedPattern);
    }
    return false;
  });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDirectory(dirPath: string): Promise<void> {
  if (!(await fileExists(dirPath))) {
    log.debug('Creating directory', { source: 'fileUtil#ensureDirectory', dirPath });
    await fs.mkdir(dirPath, { recursive: true });
  }
}

export async function readJson<T>(filePath: string): Promise<T | null> {
  if (!(await fileExists(filePath))) return null;
  log.debug('Reading JSON file', { source: 'fileUtil#readJson', filePath });
  const data = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(data) as T;
}

export async function writeJson<T>(filePath: string, data: T): Promise<void> {
  log.debug('Writing JSON file', { source: 'fileUtil#writeJson', filePath });
  await ensureDirectory(path.dirname(filePath));
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

/**
 * Writes a file transactionally: content goes to a temp file in the same
 * directory, then is atomically renamed into place. A crash or mid-write
 * interruption never leaves a partially written target file.
 */
export async function writeFileTransactional(filePath: string, content: string): Promise<void> {
  await ensureDirectory(path.dirname(filePath));
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tempPath, content, 'utf-8');
    await fs.rename(tempPath, filePath);
  } catch (error: unknown) {
    await fs.rm(tempPath, { force: true }).catch(() => { /* best effort */ });
    throw error;
  }
}
