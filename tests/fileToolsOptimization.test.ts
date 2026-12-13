import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import { isPathInScope } from '../src/utils/fileUtil.js';
import { readFileTool, writeFileTool } from '../src/tools/fileTools.js';
import { workspaceContext } from '../src/services/workspaceContext.js';
import { changeSetService } from '../src/services/changeSetService.js';
import { changeSetContext } from '../src/services/changeSetContext.js';
import { WorkspaceWriteMode, PermissionMode } from '../src/enums/workspaceEnum.js';

describe('File Tools Optimization & Scope Fencing', () => {
  const testDir = path.resolve('workspace/test-scope-sandbox');

  beforeEach(async () => {
    await fs.mkdir(testDir, { recursive: true });
    // Create sample multi-line file for progressive read testing
    const sampleContent = Array.from({ length: 50 }, (_, i) => `Line ${i + 1}: Sample code data`).join('\n');
    await fs.writeFile(path.join(testDir, 'sample.txt'), sampleContent, 'utf-8');
    await fs.writeFile(path.join(testDir, 'in-scope.ts'), '// allowed file', 'utf-8');
  });

  afterEach(async () => {
    await fs.rm(testDir, { recursive: true, force: true }).catch(() => {});
  });

  describe('isPathInScope', () => {
    it('allows all paths when scope is empty or undefined', () => {
      expect(isPathInScope('src/any/file.ts', undefined)).toBe(true);
      expect(isPathInScope('src/any/file.ts', [])).toBe(true);
    });

    it('matches exact relative paths', () => {
      const scope = ['src/auth.ts', 'src/config/index.ts'];
      expect(isPathInScope('src/auth.ts', scope)).toBe(true);
      expect(isPathInScope('./src/auth.ts', scope)).toBe(true);
      expect(isPathInScope('src/auth.test.ts', scope)).toBe(false);
      expect(isPathInScope('src/unrelated.ts', scope)).toBe(false);
    });

    it('matches directory wildcards and prefixes', () => {
      const scope = ['src/services/*', 'src/utils/'];
      expect(isPathInScope('src/services/authService.ts', scope)).toBe(true);
      expect(isPathInScope('src/utils/tokenUtil.ts', scope)).toBe(true);
      expect(isPathInScope('src/controllers/api.ts', scope)).toBe(false);
    });
  });

  describe('readFileTool progressive disclosure', () => {
    it('reads full file when line numbers are omitted', async () => {
      const session = {
        rootDir: testDir,
        writeMode: WorkspaceWriteMode.DIRECT,
        permissionMode: PermissionMode.AUTO,
      };

      const result = await workspaceContext.run(session, async () => {
        return readFileTool.invoke({ relativePath: 'sample.txt' });
      });

      expect(result).toContain('Line 1:');
      expect(result).toContain('Line 50:');
      expect(result).not.toContain('[Lines');
    });

    it('reads targeted line slices progressively when startLine and endLine are provided', async () => {
      const session = {
        rootDir: testDir,
        writeMode: WorkspaceWriteMode.DIRECT,
        permissionMode: PermissionMode.AUTO,
      };

      const result = await workspaceContext.run(session, async () => {
        return readFileTool.invoke({ relativePath: 'sample.txt', startLine: 10, endLine: 15 });
      });

      expect(result).toContain('[showing lines 10–15 of 50');
      expect(result).toContain('Line 10:');
      expect(result).toContain('Line 15:');
      expect(result).not.toContain('Line 9:');
      expect(result).not.toContain('Line 16:');
    });
  });

  describe('writeFileTool scope fencing', () => {
    it('allows writes to files within declared allowedWriteScope', async () => {
      const session = {
        rootDir: testDir,
        writeMode: WorkspaceWriteMode.DIRECT,
        permissionMode: PermissionMode.AUTO,
        allowedWriteScope: ['in-scope.ts'],
      };

      const result = await workspaceContext.run(session, async () => {
        return writeFileTool.invoke({ relativePath: 'in-scope.ts', content: '// updated content' });
      });

      expect(result).toBe('Wrote in-scope.ts');
      const updated = await fs.readFile(path.join(testDir, 'in-scope.ts'), 'utf-8');
      expect(updated).toBe('// updated content');
    });

    it('rejects writes to files outside declared allowedWriteScope', async () => {
      const session = {
        rootDir: testDir,
        writeMode: WorkspaceWriteMode.DIRECT,
        permissionMode: PermissionMode.AUTO,
        allowedWriteScope: ['in-scope.ts'],
      };

      await expect(
        workspaceContext.run(session, async () => {
          return writeFileTool.invoke({ relativePath: 'forbidden.ts', content: '// hacked' });
        }),
      ).rejects.toThrow(/outside the declared allowed_write_scope/);
    });

    it('enforces changeset allowedWriteScope in changeset staging mode', async () => {
      const changeSet = await changeSetService.createChangeSet('session-test-scope', ['src/allowed.ts']);

      await expect(
        changeSetContext.run(changeSet.changeSetId, async () => {
          return writeFileTool.invoke({ relativePath: 'src/forbidden.ts', content: '// bad' });
        }),
      ).rejects.toThrow(/outside the declared allowed_write_scope/);
    });
  });
});
