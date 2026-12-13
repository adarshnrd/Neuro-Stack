import { BaseMessage } from '@langchain/core/messages';
import { CommandArgs, CommandExecutionOptions, CommandHandler, CommandResult } from '../../types/commandTypes.js';
import { CommandName } from '../../enums/commandEnum.js';
import { AssembledContext, ContextService } from '../../services/contextService.js';
import { PromptInjector } from '../../memory/promptInjector.js';
import { runAgentLoop } from '../../llm/agentLoop.js';
import { ALL_FILE_TOOLS } from '../../tools/fileTools.js';
import { createChildLogger } from '../../logger/index.js';
import { AGENT_USAGE_GUIDE, AGENT_COMMAND_DESCRIPTION, AGENT_TOOL_GUIDANCE } from '../../constants/commandConstants.js';
import { changeSetService } from '../../services/changeSetService.js';
import { changeSetContext } from '../../services/changeSetContext.js';
import { FileChangeStatus } from '../../enums/reviewEnum.js';
import { findSessionById } from '../../database/sessionRepository.js';
import { requireAdmin } from './prHandlerUtil.js';

// ─── Module-scoped logger (not part of instance state) ───────────────────────
const log = createChildLogger('agentHandler');

// ─── Constants ────────────────────────────────────────────────────────────────
// Agent usage guide is now imported from commandConstants.ts

// ─── Handler ──────────────────────────────────────────────────────────────────

/**
 * Handles the `@AGENT` command.
 *
 * Workflow:
 * 1. Validates that the user supplied a requirement.
 * 2. Loads all context layers (rules, command template, learned patterns).
 * 3. Assembles the full prompt via {@link PromptInjector}.
 * 4. Invokes the configured LLM and returns its response as Markdown.
 */
export class AgentHandler implements CommandHandler {
  /** The command name this handler is bound to. */
  public readonly name: CommandName = CommandName.AGENT;

  /** Human-readable description shown in the `@` autocomplete popup. */
  public readonly description: string = AGENT_COMMAND_DESCRIPTION;

  /**
   * @param contextService - Loads all markdown context layers for the command.
   * @param promptInjector - Assembles the final LangChain message array from context + user input.
   */
  public constructor(
    private readonly contextService: ContextService = new ContextService(),
    private readonly promptInjector: PromptInjector = new PromptInjector(),
  ) {}

  // ── Public interface ────────────────────────────────────────────────────────

  /**
   * Entry point called by {@link CommandRegistry} when the user sends `@AGENT <requirement>`.
   *
   * @param args      - Parsed command arguments; expects `args.requirement` as a non-empty string.
   * @param sessionId - Active session identifier used for context and logging.
   * @returns A {@link CommandResult} whose `message` field contains the LLM's Markdown response.
   */
  public async execute(
    args: CommandArgs,
    sessionId: string,
    options?: CommandExecutionOptions,
  ): Promise<CommandResult> {
    const authError = await requireAdmin(sessionId);
    if (authError) return authError;

    const requirement = this.extractRequirement(args);

    log.info('Executing AGENT handler', {
      source: 'agentHandler#execute',
      sessionId,
      requirementLength: requirement.length,
    });

    if (!requirement) {
      return this.buildUsageResult(sessionId);
    }

    return this.runAgentPipeline(requirement, sessionId, options);
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  /**
   * Safely extracts and trims the requirement string from raw command args.
   *
   * @param args - Raw parsed command arguments from the parser.
   * @returns Trimmed requirement string, or an empty string if absent.
   */
  private extractRequirement(args: CommandArgs): string {
    return ((args.requirement as string | undefined) ?? '').trim();
  }

  /**
   * Returns a usage-guide result when `@AGENT` is invoked with no requirement text.
   *
   * @param sessionId - Used for structured logging only.
   * @returns A failed {@link CommandResult} containing the Markdown usage guide.
   */
  private buildUsageResult(sessionId: string): CommandResult {
    log.warn('AGENT invoked without a requirement', {
      source: 'agentHandler#buildUsageResult',
      sessionId,
    });

    return { success: false, message: AGENT_USAGE_GUIDE };
  }

  /**
   * Core pipeline: loads context → builds prompt → invokes LLM → returns result.
   *
   * @param requirement - Validated, non-empty requirement string from the user.
   * @param sessionId   - Active session identifier.
   * @returns A successful {@link CommandResult} with the LLM's Markdown response,
   *          or a failed result if the LLM invocation throws.
   */
  private async runAgentPipeline(
    requirement: string,
    sessionId: string,
    options?: CommandExecutionOptions,
  ): Promise<CommandResult> {
    try {
      const explicitModel = options?.model && options.model !== 'auto' ? options.model : undefined;
      const session = explicitModel ? null : await findSessionById(sessionId).catch(() => null);
      const preferredModel = explicitModel ?? session?.model ?? undefined;

      const context = await this.loadContext(sessionId);
      const messages = this.buildMessages(context, requirement);

      // Create a pending changeset for this agent session
      const changeSet = await changeSetService.createChangeSet(sessionId);

      // Run the tool loop within the async context so file tools stage writes
      // into this changeset
      const content = await changeSetContext.run(changeSet.changeSetId, async () => {
        return await this.runToolLoop(messages, sessionId, {
          preferredModel,
          queryId: options?.queryId,
        });
      });

      // Finalize the changeset since execution is over
      await changeSetService.finalizeChangeSet(changeSet.changeSetId);

      // Get updated changeset to count file modifications
      const updatedCs = changeSetService.getChangeSet(changeSet.changeSetId);
      const filesAdded = updatedCs?.files.filter((f) => f.status === FileChangeStatus.ADDED).length || 0;
      const filesModified = updatedCs?.files.filter((f) => f.status === FileChangeStatus.MODIFIED).length || 0;
      const filesDeleted = updatedCs?.files.filter((f) => f.status === FileChangeStatus.DELETED).length || 0;

      const hasChanges = (filesAdded + filesModified + filesDeleted) > 0;

      return {
        success: true,
        message: content,
        data: { 
          requirement, 
          sessionId,
          changeSetId: hasChanges ? changeSet.changeSetId : undefined,
          changesSummary: hasChanges ? { filesAdded, filesModified, filesDeleted } : undefined
        },
      };
    } catch (error: unknown) {
      return this.buildErrorResult(error, sessionId);
    }
  }

  /**
   * Fetches all context layers for the AGENT command via {@link ContextService}.
   *
   * @param sessionId - Used for structured logging.
   * @returns A fully populated {@link AssembledContext} object.
   */
  private async loadContext(sessionId: string): Promise<AssembledContext> {
    log.debug('Loading context for AGENT command', {
      source: 'agentHandler#loadContext',
      sessionId,
    });

    return this.contextService.loadForCommand(CommandName.AGENT, sessionId);
  }

  /**
   * Assembles the LangChain message array from all context layers and the user requirement.
   *
   * @param context     - All markdown context layers (rules, template, patterns).
   * @param requirement - The user's raw requirement description.
   * @returns Ordered array of {@link BaseMessage} objects ready for LLM invocation.
   */
  private buildMessages(context: AssembledContext, requirement: string): BaseMessage[] {
    return this.promptInjector.build3LayerPrompt(
      {
        systemRules: `${context.systemRules}\n\n${AGENT_TOOL_GUIDANCE}`,
        taskContract: context.commandTemplate,
        contextDelta: context.learnedPatterns,
      },
      requirement,
    );
  }

  /**
   * Runs the ReAct tool loop with the workspace file tools bound to the CODER
   * model. The loop retries transient provider failures and compresses its own
   * transcript; file writes are staged into the active changeset by the tools.
   *
   * @param messages  - Fully assembled LangChain message array.
   * @param sessionId - Used for structured logging.
   * @returns The agent's final response as a plain string.
   * @throws Re-throws any error from the loop so the caller can handle it uniformly.
   */
  private async runToolLoop(
    messages: BaseMessage[],
    sessionId: string,
    loopOptions?: { preferredModel?: string; queryId?: string },
  ): Promise<string> {
    log.info('Starting agent tool loop', {
      source: 'agentHandler#runToolLoop',
      sessionId,
      messageCount: messages.length,
      preferredModel: loopOptions?.preferredModel,
    });

    const loopStartTime = Date.now();
    const result = await runAgentLoop(messages, ALL_FILE_TOOLS, {
      preferredModel: loopOptions?.preferredModel,
      queryId: loopOptions?.queryId,
    });

    log.info('Agent tool loop finished', {
      source: 'agentHandler#runToolLoop',
      sessionId,
      rounds: result.rounds,
      toolCallCount: result.toolCallCount,
      compressed: result.compressed,
      hitRoundCap: result.hitRoundCap,
      durationMs: Date.now() - loopStartTime,
    });

    return result.content;
  }

  /**
   * Builds a structured error result from any thrown value.
   * Uses type-narrowing instead of `any` casts to satisfy strict TypeScript settings.
   *
   * @param error     - The caught value (may be `Error`, string, or unknown).
   * @param sessionId - Used for structured error logging.
   * @returns A failed {@link CommandResult} with a user-friendly Markdown error message.
   */
  private buildErrorResult(error: unknown, sessionId: string): CommandResult {
    const message = error instanceof Error ? error.message : String(error);
    const stack   = error instanceof Error ? error.stack   : undefined;

    log.error('AGENT handler encountered an LLM error', {
      source: 'agentHandler#buildErrorResult',
      sessionId,
      error: message,
      stack,
    });

    return {
      success: false,
      message: [
        '## ❌ Agent Error',
        '',
        'Failed to process your request:',
        '',
        `> ${message}`,
        '',
        'Please try again or rephrase your requirement.',
      ].join('\n'),
    };
  }
}
