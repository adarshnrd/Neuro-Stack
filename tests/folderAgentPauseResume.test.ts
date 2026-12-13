import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { RunStatus } from '../src/types/stateStoreTypes.js';
import { StateStore } from '../src/services/stateStore.js';

const { loopMock } = vi.hoisted(() => ({
  loopMock: {
    fn: vi.fn(),
  },
}));

vi.mock('../src/llm/agentLoop.js', () => ({
  runAgentLoop: (...args: unknown[]) => loopMock.fn(...args),
}));

vi.mock('../src/llm/llmService.js', () => ({
  invokeForRole: vi.fn(async () => 'Summary of work done'),
}));

vi.mock('../src/services/projectIndexer.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/projectIndexer.js')>();
  return {
    ...actual,
    buildProjectMap: vi.fn(async () => ({ tree: 'file.txt', fileCount: 1, manifest: {}, detectedStack: ['Node.js'] })),
  };
});

import { runFolderAgent, resumeFolderAgent } from '../src/services/folderAgentService.js';

describe('folderAgent round cap and resume', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ns-folder-agent-test-'));
    await fs.writeFile(path.join(tempDir, 'file.txt'), 'hello');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('a loop result with hitRoundCap: true saves PAUSED and can be resumed', async () => {
    // 1. First run hits round cap
    loopMock.fn.mockResolvedValueOnce({
      content: 'I reached the round cap',
      rounds: 15,
      toolCallCount: 15,
      hitRoundCap: true,
      stalled: false,
      handoffCount: 0,
    });

    const runResult = await runFolderAgent(tempDir, 'Implement task A');
    expect(runResult.status).toBe(RunStatus.PAUSED);
    expect(runResult.hitRoundCap).toBe(true);

    const store = new StateStore(tempDir);
    const savedState = await store.readState();
    expect(savedState?.status).toBe(RunStatus.PAUSED);

    // 2. Resume the run and complete it
    loopMock.fn.mockResolvedValueOnce({
      content: 'Finished remaining criteria',
      rounds: 3,
      toolCallCount: 3,
      hitRoundCap: false,
      stalled: false,
      handoffCount: 0,
    });

    const resumeResult = await resumeFolderAgent(tempDir);
    expect(resumeResult.status).toBe(RunStatus.COMPLETE);
    expect(resumeResult.content).toBe('Finished remaining criteria');
    expect(resumeResult.resumed).toBe(true);

    const finalState = await store.readState();
    expect(finalState?.status).toBe(RunStatus.COMPLETE);
  });
});
