import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { config } from '../src/config/index.js';
import { changeSetService } from '../src/services/changeSetService.js';
import { runChecks } from '../src/services/verificationService.js';
import { FileChangeStatus } from '../src/enums/reviewEnum.js';

describe('verificationService on Windows / cross-platform', () => {
  let tempWorkspace: string;
  let originalWorkspacePath: string;

  beforeEach(async () => {
    originalWorkspacePath = config.workspace.path;
    tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ns-verify-test-'));
    config.workspace.path = tempWorkspace;

    // Small fixture tsconfig.json
    const tsconfig = {
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['src/**/*'],
    };
    await fs.writeFile(path.join(tempWorkspace, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2), 'utf-8');

    // Symlink repo's node_modules so tsc / typescript is resolvable if needed
    const realNodeModules = path.resolve('node_modules');
    const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(realNodeModules, path.join(tempWorkspace, 'node_modules'), symlinkType).catch(() => {});
  });

  afterEach(async () => {
    config.workspace.path = originalWorkspacePath;
    await fs.rm(tempWorkspace, { recursive: true, force: true }).catch(() => {});
  });

  it('runs typecheck on a small fixture and returns PASS', async () => {
    const changeSet = await changeSetService.createChangeSet('session-verify-test');
    await changeSetService.addFileChange(
      changeSet.changeSetId,
      'src/math.ts',
      '',
      'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
      FileChangeStatus.ADDED,
    );

    const result = await runChecks(changeSet.changeSetId, ['typecheck']);

    expect(result.ran).toContain('typecheck');
    expect(result.allPassed).toBe(true);
    expect(result.output).toContain('$ typecheck: PASS');
  }, 30_000);

  it('reports skipped and does not fail when a script is missing from package.json', async () => {
    const pkgJson = {
      name: 'fixture-project',
      version: '1.0.0',
      scripts: {},
    };
    await fs.writeFile(path.join(tempWorkspace, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf-8');

    const changeSet = await changeSetService.createChangeSet('session-missing-script-test');
    await changeSetService.addFileChange(
      changeSet.changeSetId,
      'src/dummy.ts',
      '',
      'export const x = 1;\n',
      FileChangeStatus.ADDED,
    );

    const result = await runChecks(changeSet.changeSetId, ['test']);
    expect(result.allPassed).toBe(true);
    expect(result.output).toContain('$ test: skipped');
  }, 30_000);

  it('reports typecheck FAIL when tsc finds errors even if package.json has no tsc script', async () => {
    const pkgJson = {
      name: 'fixture-project',
      version: '1.0.0',
      scripts: {},
    };
    await fs.writeFile(path.join(tempWorkspace, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf-8');

    const changeSet = await changeSetService.createChangeSet('session-tsc-fail-test');
    await changeSetService.addFileChange(
      changeSet.changeSetId,
      'src/broken.ts',
      '',
      'export const broken: number = "not a number";\n',
      FileChangeStatus.ADDED,
    );

    const result = await runChecks(changeSet.changeSetId, ['typecheck']);
    expect(result.ran).toContain('typecheck');
    expect(result.allPassed).toBe(false);
    expect(result.output).toContain('$ typecheck: FAIL');
  }, 30_000);
});
