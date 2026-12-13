import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// Every check command fails to start, as when npx/npm is missing from PATH
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return {
    ...actual,
    execFile: (...callArgs: unknown[]) => {
      const callback = callArgs[callArgs.length - 1] as (error: Error) => void;
      callback(Object.assign(new Error('spawn npx ENOENT'), { code: 'ENOENT' }));
    },
  };
});

const { config } = await import('../src/config/index.js');
const { changeSetService } = await import('../src/services/changeSetService.js');
const { runChecks } = await import('../src/services/verificationService.js');
const { FileChangeStatus } = await import('../src/enums/reviewEnum.js');

describe('verificationService when a check cannot start', () => {
  let tempWorkspace: string;
  let originalWorkspacePath: string;

  beforeEach(async () => {
    originalWorkspacePath = config.workspace.path;
    tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ns-verify-spawn-'));
    config.workspace.path = tempWorkspace;
    await fs.writeFile(path.join(tempWorkspace, 'tsconfig.json'), '{}', 'utf-8');
  });

  afterEach(async () => {
    config.workspace.path = originalWorkspacePath;
    await fs.rm(tempWorkspace, { recursive: true, force: true }).catch(() => {});
  });

  it('reports the check as not run and the result as not passed', async () => {
    const changeSet = await changeSetService.createChangeSet('session-verify-spawn');
    await changeSetService.addFileChange(
      changeSet.changeSetId,
      'src/math.ts',
      '',
      'export const one = 1;\n',
      FileChangeStatus.ADDED,
    );

    const result = await runChecks(changeSet.changeSetId, ['typecheck']);

    expect(result.allPassed).toBe(false);
    expect(result.ran).not.toContain('typecheck');
    expect(result.output).toContain('typecheck: NOT RUN');
  });
});
