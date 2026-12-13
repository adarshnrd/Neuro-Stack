import { BaseMessage } from '@langchain/core/messages';
import { CommandArgs, CommandExecutionOptions, CommandHandler, CommandResult } from '../../types/commandTypes.js';
import { CommandName, ModelRole } from '../../enums/index.js';
import { AssembledContext, ContextService } from '../../services/contextService.js';
import { PromptInjector } from '../../memory/promptInjector.js';
import { invokeForRoleWithDetails } from '../../llm/llmService.js';
import { createChildLogger } from '../../logger/index.js';
import { PLAN_COMMAND_DESCRIPTION, PLAN_USAGE_GUIDE } from '../../constants/commandConstants.js';
import { findSessionById } from '../../database/sessionRepository.js';

const log = createChildLogger('planHandler');

/**
 * Handles the `@PLAN` command.
 * Produces an evidence-grounded, YAGNI-compliant, anti-slop technical blueprint
 * without mutating any code in the workspace.
 */
export class PlanHandler implements CommandHandler {
  public readonly name: CommandName = CommandName.PLAN;
  public readonly description: string = PLAN_COMMAND_DESCRIPTION;

  public constructor(
    private readonly contextService: ContextService = new ContextService(),
    private readonly promptInjector: PromptInjector = new PromptInjector(),
  ) {}

  public async execute(
    args: CommandArgs,
    sessionId: string,
    options?: CommandExecutionOptions,
  ): Promise<CommandResult> {
    const requirement = this.extractRequirement(args);

    log.info('Executing PLAN handler', {
      source: 'planHandler#execute',
      sessionId,
      requirementLength: requirement.length,
    });

    if (!requirement) {
      log.warn('PLAN invoked without requirement text', { source: 'planHandler#execute', sessionId });
      return { success: false, message: PLAN_USAGE_GUIDE };
    }

    try {
      const explicitModel = options?.model && options.model !== 'auto' ? options.model : undefined;
      const session = explicitModel ? null : await findSessionById(sessionId).catch(() => null);
      const preferredModel = explicitModel ?? session?.model ?? undefined;

      const context: AssembledContext = await this.contextService.loadForCommand(CommandName.PLAN, sessionId);
      const messages: BaseMessage[] = this.promptInjector.build3LayerPrompt(
        {
          systemRules: context.systemRules,
          taskContract: context.commandTemplate,
          contextDelta: context.learnedPatterns,
        },
        requirement,
      );

      log.debug('Invoking PLANNER role for implementation plan', {
        source: 'planHandler#execute',
        sessionId,
        preferredModel,
      });

      const { content: planMarkdown, modelSwitch } = await invokeForRoleWithDetails(
        ModelRole.PLANNER,
        messages,
        options?.queryId,
        preferredModel,
      );

      return {
        success: true,
        message: planMarkdown,
        modelSwitch,
        data: {
          requirement,
          sessionId,
          plan: planMarkdown,
        },
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      log.error('PLAN handler execution failed', { source: 'planHandler#execute', sessionId, error: message });
      return {
        success: false,
        message: `Plan generation failed: ${message}`,
      };
    }
  }

  private extractRequirement(args: CommandArgs): string {
    return ((args.requirement as string | undefined) ?? '').trim();
  }
}
