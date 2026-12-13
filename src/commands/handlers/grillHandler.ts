import { BaseMessage } from '@langchain/core/messages';
import { CommandArgs, CommandExecutionOptions, CommandHandler, CommandResult } from '../../types/commandTypes.js';
import { CommandName, ModelRole } from '../../enums/index.js';
import { AssembledContext, ContextService } from '../../services/contextService.js';
import { PromptInjector } from '../../memory/promptInjector.js';
import { invokeForRoleWithDetails } from '../../llm/llmService.js';
import { createChildLogger } from '../../logger/index.js';
import { GRILL_COMMAND_DESCRIPTION, GRILL_USAGE_GUIDE } from '../../constants/commandConstants.js';
import { findSessionById } from '../../database/sessionRepository.js';

const log = createChildLogger('grillHandler');

/**
 * Handles the `@GRILL` command.
 * Interviews the user with sharp, adversarial clarifying questions to expose
 * ambiguities, edge cases, scope creep, and architecture invariants.
 */
export class GrillHandler implements CommandHandler {
  public readonly name: CommandName = CommandName.GRILL;
  public readonly description: string = GRILL_COMMAND_DESCRIPTION;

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

    log.info('Executing GRILL handler', {
      source: 'grillHandler#execute',
      sessionId,
      requirementLength: requirement.length,
    });

    if (!requirement) {
      log.warn('GRILL invoked without requirement text', { source: 'grillHandler#execute', sessionId });
      return { success: false, message: GRILL_USAGE_GUIDE };
    }

    try {
      const explicitModel = options?.model && options.model !== 'auto' ? options.model : undefined;
      const session = explicitModel ? null : await findSessionById(sessionId).catch(() => null);
      const preferredModel = explicitModel ?? session?.model ?? undefined;

      const context: AssembledContext = await this.contextService.loadForCommand(CommandName.GRILL, sessionId);
      const messages: BaseMessage[] = this.promptInjector.build3LayerPrompt(
        {
          systemRules: context.systemRules,
          taskContract: context.commandTemplate,
          contextDelta: context.learnedPatterns,
        },
        requirement,
      );

      log.debug('Invoking PLANNER/CHAT role for requirement grilling interview', {
        source: 'grillHandler#execute',
        sessionId,
        preferredModel,
      });

      const { content: interviewMarkdown, modelSwitch } = await invokeForRoleWithDetails(
        ModelRole.PLANNER,
        messages,
        options?.queryId,
        preferredModel,
      );

      return {
        success: true,
        message: interviewMarkdown,
        modelSwitch,
        data: {
          requirement,
          sessionId,
          interview: interviewMarkdown,
        },
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      log.error('GRILL handler execution failed', { source: 'grillHandler#execute', sessionId, error: message });
      return {
        success: false,
        message: `Grill interview failed: ${message}`,
      };
    }
  }

  private extractRequirement(args: CommandArgs): string {
    return ((args.requirement as string | undefined) ?? '').trim();
  }
}
