import { BaseMessage, SystemMessage, HumanMessage } from '@langchain/core/messages';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('promptInjector');

export interface PromptLayers {
  /** Layer 1: Static system invariants, agent rules, and security policies (cacheable). */
  systemRules: string;
  /** Layer 2: Task Contract, command guidance, and scope boundaries. */
  taskContract?: string;
  /** Layer 3: Dynamic context delta (memory, failures, progressive recon excerpts). */
  contextDelta?: string;
}

export class PromptInjector {
  /**
   * Assembles the full prompt from markdown context strings.
   * Backward compatible with the legacy 4-argument signature.
   */
  public buildPrompt(
    systemRules: string,
    commandTemplate: string,
    learnedPatterns: string,
    userMessage: string
  ): BaseMessage[] {
    return this.build3LayerPrompt(
      {
        systemRules,
        taskContract: commandTemplate,
        contextDelta: learnedPatterns,
      },
      userMessage,
    );
  }

  /**
   * 3-Layer context assembly model:
   * Layer 1: System Invariants (cacheable)
   * Layer 2: Scoped Task Contract & Command Context
   * Layer 3: Context Delta (Recon findings, failures ledger, memory)
   */
  public build3LayerPrompt(layers: PromptLayers, userMessage: string): BaseMessage[] {
    log.debug('Assembling 3-layer prompt', { source: 'promptInjector#build3LayerPrompt' });
    const messages: BaseMessage[] = [];

    const sections: string[] = [];

    if (layers.systemRules?.trim()) {
      sections.push(layers.systemRules.trim());
    }

    if (layers.taskContract?.trim()) {
      sections.push(`## Task Contract & Command Context\n${layers.taskContract.trim()}`);
    }

    if (layers.contextDelta?.trim()) {
      sections.push(`## Context Delta & Dynamic Memory\n${layers.contextDelta.trim()}`);
    }

    const systemContent = sections.join('\n\n');
    if (systemContent.trim()) {
      messages.push(new SystemMessage(systemContent.trim()));
    }

    if (userMessage?.trim()) {
      messages.push(new HumanMessage(userMessage.trim()));
    }

    log.debug('Prompt assembly complete', {
      source: 'promptInjector#build3LayerPrompt',
      messageCount: messages.length,
      totalSystemLength: systemContent.length,
    });

    return messages;
  }
}
