import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AIMessage, BaseMessage, HumanMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { runCommandTool } from '../src/tools/shellTools.js';
import { workspaceContext } from '../src/services/workspaceContext.js';
import { WorkspaceWriteMode, PermissionMode } from '../src/enums/workspaceEnum.js';

/**
 * Mock model router with per-provider response queues. Each queued item is
 * either an AIMessage (returned) or an Error (thrown) — letting tests script
 * provider exhaustion and verify cross-model handoff.
 */
const { fakeState } = vi.hoisted(() => ({
  fakeState: {
    invocations: [] as { provider: string; messages: BaseMessage[] }[],
    queues: {} as Record<string, (AIMessage | Error)[]>,
    providers: ['primary'] as string[],
  },
}));

vi.mock('../src/llm/modelRouter.js', () => {
  const makeModel = (provider: string) => {
    const invoke = async (messages: BaseMessage[]) => {
      fakeState.invocations.push({ provider, messages });
      const item = fakeState.queues[provider]?.shift();
      if (item instanceof Error) throw item;
      return item ?? new AIMessage('default-done');
    };
    return { invoke, bindTools: () => ({ invoke }) };
  };
  return {
    resolveRoleChain: () => fakeState.providers.map((p) => ({ provider: p, model: makeModel(p) })),
  };
});

import { runAgentLoop } from '../src/llm/agentLoop.js';

const echoTool = tool(async ({ text }: { text: string }) => `echo:${text}`, {
  name: 'echo',
  description: 'Echoes text back',
  schema: z.object({ text: z.string() }),
});

const failingTool = tool(
  async () => {
    throw new Error('disk on fire');
  },
  { name: 'broken', description: 'Always fails', schema: z.object({}) },
);

const writeFileMockTool = tool(
  async ({ relativePath }: { relativePath: string; content: string }) => `Wrote ${relativePath}`,
  {
    name: 'write_file',
    description: 'Write file mock',
    schema: z.object({ relativePath: z.string(), content: z.string() }),
  },
);

const editFileMockTool = tool(
  async ({ relativePath }: { relativePath: string }) => `Edited ${relativePath}`,
  {
    name: 'edit_file',
    description: 'Edit file mock',
    schema: z.object({ relativePath: z.string(), oldText: z.string().optional(), newText: z.string().optional() }),
  },
);

const toolCall = (name: string, args: object, id: string) =>
  new AIMessage({ content: '', tool_calls: [{ name, args, id }] });

describe('runAgentLoop', () => {
  beforeEach(() => {
    fakeState.invocations = [];
    fakeState.queues = {};
    fakeState.providers = ['primary'];
  });

  it('returns immediately when the model makes no tool calls', async () => {
    fakeState.queues.primary = [new AIMessage('plain answer')];
    const result = await runAgentLoop([new HumanMessage('hi')], [echoTool]);
    expect(result.content).toBe('plain answer');
    expect(result.rounds).toBe(1);
    expect(result.toolCallCount).toBe(0);
    expect(result.handoffCount).toBe(0);
  });

  it('executes tool calls and feeds results back to the model', async () => {
    fakeState.queues.primary = [toolCall('echo', { text: 'hi' }, 'c1'), new AIMessage('final answer')];
    const result = await runAgentLoop([new HumanMessage('use the tool')], [echoTool]);

    expect(result.content).toBe('final answer');
    expect(result.rounds).toBe(2);
    expect(result.toolCallCount).toBe(1);

    const secondCall = fakeState.invocations[1].messages;
    const toolMessage = secondCall.find((m) => m.getType() === 'tool');
    expect(String(toolMessage!.content)).toBe('echo:hi');
  });

  it('feeds tool errors back as observations instead of throwing', async () => {
    fakeState.queues.primary = [toolCall('broken', {}, 'c1'), new AIMessage('recovered')];
    const result = await runAgentLoop([new HumanMessage('try it')], [failingTool]);
    expect(result.content).toBe('recovered');
    const toolMessage = fakeState.invocations[1].messages.find((m) => m.getType() === 'tool');
    expect(String(toolMessage!.content)).toContain('disk on fire');
  });

  it('stops at the round cap and produces a wrap-up answer', async () => {
    fakeState.queues.primary = [
      toolCall('echo', { text: 'a' }, 'c1'),
      toolCall('echo', { text: 'b' }, 'c2'),
      new AIMessage('wrap-up summary'),
    ];
    const result = await runAgentLoop([new HumanMessage('loop')], [echoTool], { maxToolRounds: 2 });
    expect(result.content).toBe('wrap-up summary');
    expect(result.hitRoundCap).toBe(true);
    expect(result.rounds).toBe(2);
  });

  // ── Cross-model handoff (Phase F) ──

  it('hands off to the next provider when the primary is exhausted', async () => {
    fakeState.providers = ['primary', 'secondary'];
    fakeState.queues.primary = [new Error('429 quota exceeded')];
    fakeState.queues.secondary = [new AIMessage('done by secondary')];

    const handoffs: { from: string; to: string }[] = [];
    const result = await runAgentLoop([new HumanMessage('go')], [echoTool], {
      onHandoff: (info) => {
        handoffs.push({ from: info.fromProvider, to: info.toProvider });
      },
    });

    expect(result.content).toBe('done by secondary');
    expect(result.handoffCount).toBe(1);
    expect(handoffs).toEqual([{ from: 'primary', to: 'secondary' }]);
  });

  it('preserves progress across a mid-task handoff', async () => {
    fakeState.providers = ['primary', 'secondary'];
    // primary does one tool round, then exhausts; secondary finishes
    fakeState.queues.primary = [toolCall('echo', { text: 'x' }, 'c1'), new Error('rate limit reached')];
    fakeState.queues.secondary = [new AIMessage('finished after handoff')];

    const result = await runAgentLoop([new HumanMessage('go')], [echoTool]);
    expect(result.content).toBe('finished after handoff');
    expect(result.handoffCount).toBe(1);
    expect(result.toolCallCount).toBe(1); // the primary's tool work was not lost
  });

  it('throws an exhaustion error when every provider is spent', async () => {
    fakeState.providers = ['primary', 'secondary'];
    fakeState.queues.primary = [new Error('quota exceeded')];
    fakeState.queues.secondary = [new Error('429 too many requests')];

    await expect(runAgentLoop([new HumanMessage('go')], [echoTool])).rejects.toThrow(/429|quota/i);
  });

  it('does not hand off on a fatal (non-exhaustion) error', async () => {
    fakeState.providers = ['primary', 'secondary'];
    fakeState.queues.primary = [new Error('400 bad request: unknown field "foo"')];
    fakeState.queues.secondary = [new AIMessage('should not reach here')];

    await expect(runAgentLoop([new HumanMessage('go')], [echoTool])).rejects.toThrow(/bad request/);
  });

  it('skips a provider with an invalid API key and keeps going down the chain', async () => {
    fakeState.providers = ['gemini', 'groq', 'nvidia'];
    fakeState.queues.gemini = [new Error('You exceeded your current quota')];
    fakeState.queues.groq = [new Error('401 {"error":{"message":"Invalid API Key","code":"invalid_api_key"}}')];
    fakeState.queues.nvidia = [new AIMessage('done by nvidia')];

    const result = await runAgentLoop([new HumanMessage('go')], [echoTool]);
    expect(result.content).toBe('done by nvidia');
    expect(result.handoffCount).toBe(2);
  });

  it('nudges, then stops, a model that keeps repeating the same tool call with the same result', async () => {
    fakeState.queues.primary = [
      ...Array.from({ length: 5 }, (_, index) => toolCall('echo', { text: 'same' }, `c${index}`)),
      new AIMessage('stopped repeating — summary'),
    ];
    const result = await runAgentLoop([new HumanMessage('go')], [echoTool]);

    expect(result.stalled).toBe(true);
    expect(result.hitRoundCap).toBe(false);
    expect(result.rounds).toBe(5);
    expect(result.content).toBe('stopped repeating — summary');

    // After the 3rd identical round the model is told to stop repeating itself
    const fourthCall = fakeState.invocations[3].messages.map((m) => String(m.content));
    expect(fourthCall.some((text) => text.includes('exact same tool call'))).toBe(true);
  });

  it('does not treat different results as a stall', async () => {
    fakeState.queues.primary = [
      toolCall('echo', { text: 'a' }, 'c1'),
      toolCall('echo', { text: 'b' }, 'c2'),
      toolCall('echo', { text: 'c' }, 'c3'),
      toolCall('echo', { text: 'd' }, 'c4'),
      toolCall('echo', { text: 'e' }, 'c5'),
      new AIMessage('done'),
    ];
    const result = await runAgentLoop([new HumanMessage('go')], [echoTool]);
    expect(result.stalled).toBe(false);
    expect(result.rounds).toBe(6);
  });

  it('surfaces the quota error (resumable) when the last provider only fails on a bad key', async () => {
    fakeState.providers = ['gemini', 'groq'];
    fakeState.queues.gemini = [new Error('You exceeded your current quota')];
    fakeState.queues.groq = [new Error('401 Invalid API Key')];

    await expect(runAgentLoop([new HumanMessage('go')], [echoTool])).rejects.toThrow(/quota/);
  });

  // ── Phase 1 Done When Tests ──

  it('after compression the transcript still names every changed file', async () => {
    fakeState.queues.primary = [
      toolCall('write_file', { relativePath: 'src/alpha.ts', content: 'alpha' }, 'c1'),
      toolCall('edit_file', { relativePath: 'src/beta.ts', oldText: 'x', newText: 'y' }, 'c2'),
      toolCall('echo', { text: 'z'.repeat(95_000) }, 'c3'),
      new AIMessage('done'),
    ];

    const result = await runAgentLoop(
      [new HumanMessage('task')],
      [writeFileMockTool, editFileMockTool, echoTool],
      { maxToolRounds: 5 },
    );

    expect(result.compressed).toBe(true);

    const lastInvocation = fakeState.invocations[fakeState.invocations.length - 1];
    const messagesText = lastInvocation.messages.map((m) => String(m.content)).join('\n');
    expect(messagesText).toContain('Files changed so far:');
    expect(messagesText).toContain('src/alpha.ts (write, round 1)');
    expect(messagesText).toContain('src/beta.ts (edit, round 2)');
  });

  it('a transcript with large write_file arguments triggers compression', async () => {
    fakeState.queues.primary = [
      toolCall('write_file', { relativePath: 'file1.ts', content: 'a'.repeat(35_000) }, 'c1'),
      toolCall('write_file', { relativePath: 'file2.ts', content: 'b'.repeat(35_000) }, 'c2'),
      toolCall('write_file', { relativePath: 'file3.ts', content: 'c'.repeat(35_000) }, 'c3'),
      new AIMessage('done'),
    ];

    const result = await runAgentLoop(
      [new HumanMessage('task')],
      [writeFileMockTool],
      { maxToolRounds: 5 },
    );

    expect(result.compressed).toBe(true);
  });

  it('aborting mid-loop stops within one round and kills a running sleep', async () => {
    const controller = new AbortController();
    const session = {
      rootDir: process.cwd(),
      writeMode: WorkspaceWriteMode.DIRECT,
      permissionMode: PermissionMode.AUTO,
    };

    fakeState.queues.primary = [
      toolCall('run_command', { command: 'node -e "setTimeout(()=>{}, 10000)"' }, 'c1'),
      new AIMessage('should never reach here'),
    ];

    const startTime = Date.now();

    setTimeout(() => {
      controller.abort();
    }, 50);

    await expect(
      workspaceContext.run(session, () =>
        runAgentLoop([new HumanMessage('run sleep')], [runCommandTool], { signal: controller.signal }),
      ),
    ).rejects.toThrow(/aborted/i);

    const elapsedMs = Date.now() - startTime;
    expect(elapsedMs).toBeLessThan(3_000);
    expect(fakeState.invocations.length).toBe(1);
  });

  it('hands off to backup provider after retries exhaust on transient 503 errors', async () => {
    vi.useFakeTimers();
    try {
      fakeState.providers = ['primary', 'secondary'];
      fakeState.queues.primary = [
        new Error('503 Service Unavailable'),
        new Error('503 Service Unavailable'),
        new Error('503 Service Unavailable'),
      ];
      fakeState.queues.secondary = [new AIMessage('recovered on secondary')];

      const pending = runAgentLoop([new HumanMessage('go')], [echoTool]);
      await vi.advanceTimersByTimeAsync(15_000);
      const result = await pending;

      expect(result.content).toBe('recovered on secondary');
      expect(result.handoffCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
