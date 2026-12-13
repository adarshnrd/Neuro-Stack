import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { config } from '../src/config/index.js';
import { changeSetService } from '../src/services/changeSetService.js';
import { writeFileTool, deleteFileTool } from '../src/tools/fileTools.js';
import { changeSetContext } from '../src/services/changeSetContext.js';
import { FileChangeStatus } from '../src/enums/reviewEnum.js';

describe('changeSetService and fileTools', () => {
  let tempWorkspace: string;
  let originalWorkspacePath: string;

  beforeEach(async () => {
    originalWorkspacePath = config.workspace.path;
    tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ns-changeset-test-'));
    config.workspace.path = tempWorkspace;
  });

  afterEach(async () => {
    config.workspace.path = originalWorkspacePath;
    await fs.rm(tempWorkspace, { recursive: true, force: true });
  });

  it('staging empty content for an existing file, then accept: the file exists and is empty', async () => {
    const filePath = 'keep.txt';
    const fullPath = path.join(tempWorkspace, filePath);
    await fs.writeFile(fullPath, 'initial content');

    const changeSet = await changeSetService.createChangeSet('session-empty-test');

    // Stage empty content via writeFileTool
    await changeSetContext.run(changeSet.changeSetId, async () => {
      await writeFileTool.invoke({ relativePath: filePath, content: '' });
    });

    const updatedChangeSet = changeSetService.getChangeSet(changeSet.changeSetId);
    expect(updatedChangeSet?.files[0].status).toBe(FileChangeStatus.MODIFIED);
    expect(updatedChangeSet?.files[0].proposedContent).toBe('');

    // Accept the changeset
    await changeSetService.acceptChangeSet(changeSet.changeSetId);

    // Verify the file still exists on disk and is empty
    const stats = await fs.stat(fullPath);
    expect(stats.isFile()).toBe(true);
    const contentOnDisk = await fs.readFile(fullPath, 'utf-8');
    expect(contentOnDisk).toBe('');
  });

  it('accept with a file changed on disk throws and writes nothing', async () => {
    const file1Path = 'file1.txt';
    const file2Path = 'file2.txt';
    const fullPath1 = path.join(tempWorkspace, file1Path);
    const fullPath2 = path.join(tempWorkspace, file2Path);

    await fs.writeFile(fullPath1, 'original-1');
    await fs.writeFile(fullPath2, 'original-2');

    const changeSet = await changeSetService.createChangeSet('session-conflict-test');

    // Stage changes for both files
    await changeSetContext.run(changeSet.changeSetId, async () => {
      await writeFileTool.invoke({ relativePath: file1Path, content: 'new-1' });
      await writeFileTool.invoke({ relativePath: file2Path, content: 'new-2' });
    });

    // Simulate external edit on file2 before accept
    await fs.writeFile(fullPath2, 'human-external-edit');

    // Accepting must fail and write nothing
    await expect(changeSetService.acceptChangeSet(changeSet.changeSetId)).rejects.toThrow(
      /conflict detected.*file2\.txt/i,
    );

    // Verify file1 was NOT updated (writes nothing)
    expect(await fs.readFile(fullPath1, 'utf-8')).toBe('original-1');
    expect(await fs.readFile(fullPath2, 'utf-8')).toBe('human-external-edit');
  });

  it('deleteFileTool explicitly stages DELETED status and deletes on accept', async () => {
    const filePath = 'delete-me.txt';
    const fullPath = path.join(tempWorkspace, filePath);
    await fs.writeFile(fullPath, 'to be deleted');

    const changeSet = await changeSetService.createChangeSet('session-delete-test');

    await changeSetContext.run(changeSet.changeSetId, async () => {
      await deleteFileTool.invoke({ relativePath: filePath });
    });

    const updatedChangeSet = changeSetService.getChangeSet(changeSet.changeSetId);
    expect(updatedChangeSet?.files[0].status).toBe(FileChangeStatus.DELETED);

    await changeSetService.acceptChangeSet(changeSet.changeSetId);

    const exists = await fs.access(fullPath).then(() => true).catch(() => false);
    expect(exists).toBe(false);
  });
});
