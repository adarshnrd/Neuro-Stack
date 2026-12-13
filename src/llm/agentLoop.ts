import { AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { StructuredToolInterface } from '@langchain/core/tools';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Logger } from 'winston';
import { LLMProvider, ModelRole } from '../enums/index.js';
import { resolveRoleChain } from './modelRouter.js';
import {
  classifyProviderError,
  contentToString,
  invokeForRole,
  invokeModelWithRetry,
  isExhaustionError,
  ProviderErrorKind,
  shouldFailOver,
} from './llmService.js';
import { createChildLogger, withQueryId } from '../logger/index.js';

const log = createChildLogger('agentLoop');

const MAX_TOOL_ROUNDS = 15;
const TOOL_RESULT_MAX_CHARS = 8_000;
const TRANSCRIPT_CHAR_BUDGET = 90_000;
const KEEP_RECENT_ROUNDS = 2;
// On a provider handoff, compress harder — the next provider may have a much
// smaller context/token budget (e.g. Groq's free-tier TPM).
const KEEP_RECENT_ROUNDS_ON_HANDOFF = 1;
// Identical consecutive rounds (same calls, same results) before nudging / stopping the agent.
const STALL_NUDGE_REPEATS = 3;
const STALL_STOP_REPEATS = 5;

// Proactive per-provider transcript budgets (chars ≈ 4×tokens). Kept well under
// each provider's real limit so we compress BEFORE a hard context/rate error —
// this matters most right after a handoff to a smaller-budget provider.
const DEFAULT_PROVIDER_BUDGET = 90_000;
const PROVIDER_CHAR_BUDGET: Partial<Record<LLMProvider, number>> = {
  [LLMProvider.GEMINI]: 400_000,
  [LLMProvider.GROQ]: 28_000, // free-tier ~12k TPM
  [LLMProvider.NVIDIA]: 60_000,
  [LLMProvider.NVIDIA_ULTRA]: 120_000,
};

export interface HandoffInfo {
  fromProvider: string;
  toProvider: string;
  reason: string;
  round: number;
}

export interface AgentLoopOptions {
  queryId?: string;
  maxToolRounds?: number;
  /** Called after each round with the tools that ran — lets callers persist progress. */
  onEvent?: (event: AgentLoopEvent) => void | Promise<void>;
  /** Called when the coder loop fails over from one provider to another mid-task. */
  onHandoff?: (info: HandoffInfo) => void | Promise<void>;
  /** Preferred model/provider to prioritize first in the tool-calling chain. */
  preferredModel?: string;
  /** Abort signal to cancel execution mid-loop. */
  signal?: AbortSignal;
}

export interface AgentLoopEvent {
  round: number;
  toolCalls: { name: string; args: unknown }[];
  compressed: boolean;
}

export interface AgentLoopResult {
  content: string;
  rounds: number;
  toolCallCount: number;
  compressed: boolean;
  hitRoundCap: boolean;
  /** True when the loop was stopped for repeating the same tool call with the same result. */
  stalled: boolean;
  /** How many times the loop handed off to a different provider mid-task. */
  handoffCount: number;
}

/**
 * ReAct-style execute-observe loop: the CODER model is invoked with bound
 * tools; returned tool calls are executed and their results appended as
 * observations, repeating until the model answers without tool calls or the
 * round cap is hit. Older rounds are compressed via the SUMMARIZER role when
 * the transcript outgrows its budget.
 *
 * The loop is transport-only: staging/review semantics live in the tools
 * themselves (write_file stages into the active changeset).
 */
export async function runAgentLoop(
  initialMessages: BaseMessage[],
  tools: StructuredToolInterface[],
  options: AgentLoopOptions = {},
): Promise<AgentLoopResult> {
  const traceLog = options.queryId ? withQueryId(log, options.queryId) : log;
  const maxRounds = options.maxToolRounds ?? MAX_TOOL_ROUNDS;

  // Full coder provider chain — the loop fails over across these on exhaustion.
  // Step 1.8: resolveRoleChain handles preferredModel ordering directly.
  const chain = resolveRoleChain(ModelRole.CODER, options.preferredModel).filter((entry) => entry.model.bindTools);
  if (chain.length === 0) {
    throw new Error('No CODER provider supports tool binding');
  }
  const toolsByName = new Map(tools.map((t) => [t.name, t]));

  // Step 1.6: Structured ledger maintained by code to survive summarization
  const ledger: AgentLedger = {
    filesRead: new Map(),
    filesChanged: new Map(),
    commandsRun: [],
  };

  const head: BaseMessage[] = [...initialMessages];
  // Each segment is one complete round: [AIMessage(tool_calls), ...ToolMessages].
  // Compression only ever removes whole segments, so tool-call/result pairing
  // stays valid across a provider switch.
  const roundSegments: BaseMessage[][] = [];
  let summaryMessage: HumanMessage | null = null;
  let toolCallCount = 0;
  let compressed = false;

  // Active provider state (advances on handoff).
  let providerIdx = 0;
  let boundModel = bindTools(chain[0].model, tools);
  let handoffCount = 0;
  let lastExhaustionError: unknown = null;

  // Stall detection state (see STALL_* constants)
  let lastRoundSignature = '';
  let repeatedRounds = 0;

  const transcript = (): BaseMessage[] => [
    ...head,
    ...(summaryMessage ? [summaryMessage] : []),
    ...roundSegments.flat(),
  ];

  const compressOld = async (keepRecent: number): Promise<void> => {
    if (roundSegments.length > keepRecent) {
      const older = roundSegments.splice(0, roundSegments.length - keepRecent);
      summaryMessage = await compressSegments(summaryMessage, older, ledger, options.queryId);
      compressed = true;
    }
  };

  /**
   * Invokes the current provider; on an EXHAUSTED error, hands off to the next
   * provider in the chain (compressing the transcript first so a smaller-budget
   * model can accept it) and retries. Throws only when every provider is spent.
   */
  const invokeCoder = async (round: number, wrapUpMessage: HumanMessage | null): Promise<AIMessage> => {
    const wrapUp = wrapUpMessage !== null;
    for (;;) {
      if (options.signal?.aborted) {
        throw new Error('Agent loop aborted');
      }

      // Proactive fit: compress to the current provider's budget before calling,
      // so we don't waste a round discovering the transcript is too large.
      const budget = PROVIDER_CHAR_BUDGET[chain[providerIdx].provider] ?? DEFAULT_PROVIDER_BUDGET;
      if (charCount(transcript()) > budget) {
        await compressOld(KEEP_RECENT_ROUNDS_ON_HANDOFF);
      }

      try {
        const model = wrapUp ? chain[providerIdx].model : boundModel;
        return (await invokeModelWithRetry(
          model,
          transcript().concat(wrapUpMessage ? [wrapUpMessage] : []),
          options.queryId,
          `coder@${chain[providerIdx].provider}${wrapUp ? ':wrapup' : ''}`,
          options.signal,
        )) as AIMessage;
      } catch (error: unknown) {
        if (options.signal?.aborted) throw error;
        if (isExhaustionError(error)) lastExhaustionError = error;
        // invokeModelWithRetry already exhausted in-place retries for RETRYABLE errors (e.g. 503/timeout);
        // fail over to the next provider instead of crashing the run when backups exist.
        const canFailOver = shouldFailOver(error) || classifyProviderError(error) === ProviderErrorKind.RETRYABLE;
        if (!canFailOver) throw error;
        // Every provider is spent. If any of them hit a quota, surface that so the
        // run PAUSES (resumable once limits reset) rather than failing on a bad key.
        if (providerIdx >= chain.length - 1) throw lastExhaustionError ?? error;

        const fromProvider = chain[providerIdx].provider;
        providerIdx++;
        boundModel = bindTools(chain[providerIdx].model, tools);
        handoffCount++;
        await compressOld(KEEP_RECENT_ROUNDS_ON_HANDOFF);

        const info: HandoffInfo = {
          fromProvider,
          toProvider: chain[providerIdx].provider,
          reason: error instanceof Error ? error.message : String(error),
          round,
        };
        traceLog.warn('Coder provider exhausted — handing off', { source: 'agentLoop#invokeCoder', ...info });
        await options.onHandoff?.(info);
      }
    }
  };

  for (let round = 1; round <= maxRounds; round++) {
    if (options.signal?.aborted) {
      traceLog.info('Agent loop aborted by signal before round', { source: 'agentLoop#runAgentLoop', round });
      throw new Error('Agent loop aborted');
    }

    const response = await invokeCoder(round, null);

    const toolCalls = response.tool_calls ?? [];
    if (toolCalls.length === 0) {
      traceLog.info('Agent loop complete', {
        source: 'agentLoop#runAgentLoop',
        rounds: round,
        toolCallCount,
        handoffCount,
      });
      return { content: contentToString(response.content), rounds: round, toolCallCount, compressed, hitRoundCap: false, stalled: false, handoffCount };
    }

    // Store a normalized assistant message (string content + tool_calls) so the
    // transcript stays portable — a provider switch mid-loop must not choke on
    // another provider's content format (e.g. Groq rejects Gemini's block form).
    const segment: BaseMessage[] = [normalizeAssistant(response)];
    for (const call of toolCalls) {
      if (options.signal?.aborted) {
        traceLog.info('Agent loop aborted during tool execution', { source: 'agentLoop#runAgentLoop', round });
        throw new Error('Agent loop aborted');
      }
      toolCallCount++;
      const result = await executeTool(toolsByName, call.name, call.args, traceLog, options.signal);
      segment.push(new ToolMessage({ content: result, tool_call_id: call.id ?? `call_${toolCallCount}` }));
      updateLedger(ledger, call.name, call.args, result, round);
    }

    // Stall guard: weaker models sometimes repeat the exact same call forever
    // (e.g. re-running a test that already passes). Nudge, then force a wrap-up.
    const roundSignature = JSON.stringify([
      toolCalls.map((call) => [call.name, call.args]),
      segment.slice(1).map((message) => contentToString(message.content)),
    ]);
    repeatedRounds = roundSignature === lastRoundSignature ? repeatedRounds + 1 : 1;
    lastRoundSignature = roundSignature;
    if (repeatedRounds === STALL_NUDGE_REPEATS) segment.push(STALL_NUDGE_MESSAGE);
    roundSegments.push(segment);

    if (charCount(transcript()) > TRANSCRIPT_CHAR_BUDGET) {
      await compressOld(KEEP_RECENT_ROUNDS);
      traceLog.info('Transcript compressed', { source: 'agentLoop#runAgentLoop', round });
    }

    if (options.onEvent) {
      await options.onEvent({
        round,
        compressed,
        toolCalls: toolCalls.map((c) => ({ name: c.name, args: c.args })),
      });
    }

    if (repeatedRounds >= STALL_STOP_REPEATS) {
      traceLog.warn('Agent loop stalled — same tool call and result repeated', {
        source: 'agentLoop#runAgentLoop',
        round,
        repeatedRounds,
        toolCallCount,
      });
      const stallWrapUp = await invokeCoder(round, STALL_WRAP_UP_MESSAGE);
      return { content: contentToString(stallWrapUp.content), rounds: round, toolCallCount, compressed, hitRoundCap: false, stalled: true, handoffCount };
    }
  }

  // Round cap hit — one final call (with handoff support) for a coherent answer
  traceLog.warn('Agent loop hit round cap', { source: 'agentLoop#runAgentLoop', maxRounds, toolCallCount });
  const wrapUp = await invokeCoder(maxRounds, WRAP_UP_MESSAGE);
  return { content: contentToString(wrapUp.content), rounds: maxRounds, toolCallCount, compressed, hitRoundCap: true, stalled: false, handoffCount };
}

const WRAP_UP_MESSAGE = new HumanMessage(
  'You have reached the tool-call budget. Summarize what you accomplished, what remains to be done, and any changes made.',
);

const STALL_NUDGE_MESSAGE = new HumanMessage(
  'You have now made the exact same tool call with the exact same result several times in a row. Repeating it will ' +
    'not change anything. If the task is complete, stop calling tools and give your final summary; otherwise take a ' +
    'different action.',
);

const STALL_WRAP_UP_MESSAGE = new HumanMessage(
  'You kept repeating the same tool call with the same result, so the run is being stopped. Summarize what you ' +
    'accomplished, the final build/test state, and anything that remains to be done.',
);

/** Binds tools to a model, asserting the capability the chain filter already guaranteed. */
function bindTools(model: BaseChatModel, tools: StructuredToolInterface[]) {
  if (!model.bindTools) throw new Error('Model does not support tool binding');
  return model.bindTools(tools);
}

/**
 * Rebuilds an assistant message with plain string content while preserving its
 * tool calls, so the stored transcript is accepted by any provider regardless
 * of the block/content shape the originating provider emitted.
 */
function normalizeAssistant(msg: AIMessage): AIMessage {
  return new AIMessage({
    content: typeof msg.content === 'string' ? msg.content : contentToString(msg.content),
    tool_calls: msg.tool_calls ?? [],
  });
}

// ── Internals ──────────────────────────────────────────────────────────────────

interface AgentLedger {
  filesRead: Map<string, { lines: number; round: number }>;
  filesChanged: Map<string, { action: 'edit' | 'write' | 'delete'; round: number }>;
  commandsRun: { command: string; exitCode: string | number; round: number }[];
}

function updateLedger(
  ledger: AgentLedger,
  toolName: string,
  rawArgs: unknown,
  result: string,
  round: number,
): void {
  const args = typeof rawArgs === 'object' && rawArgs !== null ? (rawArgs as Record<string, unknown>) : {};
  const relativePath = typeof args.relativePath === 'string' ? args.relativePath : '';

  if (toolName === 'read_file' && relativePath) {
    const lineCount = result.split(/\r?\n/).length;
    ledger.filesRead.set(relativePath, { lines: lineCount, round });
  } else if (toolName === 'edit_file' && relativePath) {
    ledger.filesChanged.set(relativePath, { action: 'edit', round });
  } else if (toolName === 'write_file' && relativePath) {
    ledger.filesChanged.set(relativePath, { action: 'write', round });
  } else if (toolName === 'delete_file' && relativePath) {
    ledger.filesChanged.set(relativePath, { action: 'delete', round });
  } else if (toolName === 'run_command' && typeof args.command === 'string') {
    let exitCode: string | number = 'unknown';
    const exitMatch = result.match(/\[exit (\d+)\]/);
    if (exitMatch) {
      exitCode = parseInt(exitMatch[1], 10);
    } else if (result.includes('[TIMED OUT]')) {
      exitCode = 'TIMED OUT';
    }
    ledger.commandsRun.push({ command: args.command, exitCode, round });
    if (ledger.commandsRun.length > 10) {
      ledger.commandsRun.shift();
    }
  }
}

function formatLedger(ledger: AgentLedger): string {
  const changedStr =
    ledger.filesChanged.size > 0
      ? Array.from(ledger.filesChanged.entries())
          .map(([p, info]) => `${p} (${info.action}, round ${info.round})`)
          .join(', ')
      : '(none)';

  const readStr =
    ledger.filesRead.size > 0 ? Array.from(ledger.filesRead.keys()).join(', ') : '(none)';

  const commandsStr =
    ledger.commandsRun.length > 0
      ? ledger.commandsRun
          .map((c) => `${c.command} -> exit ${c.exitCode} (round ${c.round})`)
          .join('; ')
      : '(none)';

  return [
    '[Earlier work, compressed]',
    `Files changed so far: ${changedStr}`,
    `Files read so far: ${readStr}`,
    `Last commands: ${commandsStr}`,
  ].join('\n');
}

async function executeTool(
  toolsByName: Map<string, StructuredToolInterface>,
  name: string,
  args: unknown,
  traceLog: Logger,
  signal?: AbortSignal,
): Promise<string> {
  const selectedTool = toolsByName.get(name);
  if (!selectedTool) return `Error: unknown tool "${name}"`;

  try {
    const result = await selectedTool.invoke(args ?? {}, { signal });
    const text = typeof result === 'string' ? result : JSON.stringify(result);
    if (text.length > TOOL_RESULT_MAX_CHARS) {
      const head = text.slice(0, 2_000);
      const tail = text.slice(-(TOOL_RESULT_MAX_CHARS - 2_000));
      return `${head}\n\n… [truncated ${text.length - TOOL_RESULT_MAX_CHARS} characters of intermediate output] …\n\n${tail}`;
    }
    return text;
  } catch (error: unknown) {
    if (signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    traceLog.warn('Tool execution failed — feeding error back to model', {
      source: 'agentLoop#executeTool',
      tool: name,
      error: message,
    });
    return `Error executing ${name}: ${message}`;
  }
}

function charCount(messages: BaseMessage[]): number {
  return messages.reduce((total, m) => {
    let count = contentToString(m.content).length;
    if (m instanceof AIMessage && m.tool_calls && m.tool_calls.length > 0) {
      count += JSON.stringify(m.tool_calls).length;
    }
    return total + count;
  }, 0);
}

function renderSegments(segments: BaseMessage[][]): string {
  return segments
    .flat()
    .map((m) => {
      if (m instanceof ToolMessage) return `[tool result] ${contentToString(m.content)}`;
      const ai = m as AIMessage;
      const calls = (ai.tool_calls ?? [])
        .map((c) => `${c.name}(${JSON.stringify(c.args)})`)
        .join(', ');
      return `[assistant] ${contentToString(ai.content)}${calls ? ` → calls: ${calls}` : ''}`;
    })
    .join('\n');
}

async function compressSegments(
  previousSummary: HumanMessage | null,
  segments: BaseMessage[][],
  ledger: AgentLedger,
  queryId?: string,
): Promise<HumanMessage> {
  const rendered = renderSegments(segments).slice(0, 40_000);
  const prior = previousSummary ? `Previous summary:\n${contentToString(previousSummary.content)}\n\n` : '';
  const ledgerHeader = formatLedger(ledger);

  let summary = '(summary unavailable)';
  try {
    summary = await invokeForRole(
      ModelRole.SUMMARIZER,
      [
        new SystemMessage(
          'You compress agent work transcripts. Preserve: files read/written/deleted, key findings, decisions made, and outstanding work. Be terse but complete.',
        ),
        new HumanMessage(`${prior}Transcript to compress:\n${rendered}`),
      ],
      queryId,
    );
  } catch (error: unknown) {
    log.warn('Summarizer call failed — continuing with ledger only', {
      source: 'agentLoop#compressSegments',
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return new HumanMessage(`${ledgerHeader}\nSummary: ${summary}`);
}
