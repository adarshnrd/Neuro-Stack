import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import { constants as fsConstants } from 'fs';
import { WorkspaceWriteMode, PermissionMode } from '../enums/workspaceEnum.js';
import { ApprovalBroker, WorkspaceSession } from '../types/workspaceTypes.js';
import { config } from '../config/index.js';
import { ValidationError } from '../errors/validationError.js';
import { WorkspaceOperationError } from '../errors/workspaceError.js';
import { resolveInsideRoot } from '../utils/fileUtil.js';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('workspaceService');

export interface OpenWorkspaceOptions {
  writeMode?: WorkspaceWriteMode;
  permissionMode?: PermissionMode;
  approvalBroker?: ApprovalBroker;
}

/**
 * Validates and opens a folder as an agent workspace.
 *
 * Guards: the path must exist, be a directory, be writable, and not be a
 * sensitive root (filesystem root or the user's home directory) — those are
 * refused so an autonomous agent can never be pointed at the whole machine.
 */
export async function openWorkspace(
  rootDirInput: string,
  options: OpenWorkspaceOptions = {},
): Promise<WorkspaceSession> {
  const rootDir = path.resolve(rootDirInput);

  const stat = await fs.stat(rootDir).catch(() => null);
  if (!stat) throw new WorkspaceOperationError('open', `Folder does not exist: ${rootDir}`, { rootDir });
  if (!stat.isDirectory()) throw new WorkspaceOperationError('open', `Not a directory: ${rootDir}`, { rootDir });

  if (isSensitiveRoot(rootDir)) {
    throw new WorkspaceOperationError('open', `Refusing to open a sensitive root directory: ${rootDir}`, { rootDir });
  }

  try {
    await fs.access(rootDir, fsConstants.W_OK);
  } catch {
    throw new WorkspaceOperationError('open', `Folder is not writable: ${rootDir}`, { rootDir });
  }

  const session: WorkspaceSession = {
    rootDir,
    writeMode: options.writeMode ?? WorkspaceWriteMode.DIRECT,
    permissionMode: options.permissionMode ?? PermissionMode.AUTO,
    approvalBroker: options.approvalBroker,
  };

  log.info('Workspace opened', {
    source: 'workspaceService#openWorkspace',
    rootDir,
    writeMode: session.writeMode,
    permissionMode: session.permissionMode,
  });

  return session;
}

/**
 * Returns available root drives on the host machine.
 * On Windows, probes drive letters A: through Z: and returns accessible drives (e.g. ['C:\\', 'D:\\', 'E:\\']).
 * On POSIX systems, returns ['/'].
 */
export function getAvailableDrives(): string[] {
  if (process.platform !== 'win32') {
    return ['/'];
  }

  const drives: string[] = [];
  for (let charCode = 65; charCode <= 90; charCode++) {
    const driveRoot = `${String.fromCharCode(charCode)}:\\`;
    try {
      fsSync.accessSync(driveRoot, fsSync.constants.R_OK);
      drives.push(driveRoot);
    } catch {
      // Drive not present or not accessible — ignore
    }
  }

  return drives.length > 0 ? drives : ['C:\\'];
}

/**
 * Resolves a user-supplied folder path. When `FOLDER_AGENT_ROOT` (browseRoot) is
 * configured, guarantees it sits inside that root directory.
 * When browseRoot is not configured, allows any accessible directory across available drives.
 * Throws ValidationError if path is missing, malformed, or outside browseRoot.
 */
export function resolveAllowedFolder(requestedPath: unknown): string {
  if (typeof requestedPath !== 'string' || !requestedPath.trim()) {
    throw new ValidationError('path', 'is required');
  }

  const resolved = path.resolve(requestedPath.trim());
  const base = config.folderAgent.browseRoot;

  if (base) {
    try {
      return resolveInsideRoot(base, path.relative(base, resolved));
    } catch {
      throw new ValidationError('path', 'must be inside the allowed folder root');
    }
  }

  return resolved;
}

/** True for the filesystem root or the user's home directory. */
export function isSensitiveRoot(resolvedPath: string): boolean {
  const normalized = resolvedPath.replace(/[/\\]+$/, '') || path.parse(resolvedPath).root.replace(/[/\\]+$/, '');
  const roots = [
    path.parse(resolvedPath).root.replace(/[/\\]+$/, ''),
    os.homedir().replace(/[/\\]+$/, ''),
  ];
  return roots.includes(normalized);
}
