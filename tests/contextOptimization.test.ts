import { describe, it, expect } from 'vitest';
import { ContextLoader } from '../src/memory/contextLoader.js';
import { ContextService } from '../src/services/contextService.js';
import { PromptInjector } from '../src/memory/promptInjector.js';
import { CommandName } from '../src/enums/commandEnum.js';
import { renderPromptTemplate, REQUIREMENT_ANALYSIS_PROMPT } from '../src/constants/promptTemplates.js';

describe('Context & Token Optimization', () => {
  const loader = new ContextLoader();
  const contextService = new ContextService();
  const injector = new PromptInjector();

  it('dynamically scopes rules for @AGENT (omits plan_and_grill_guidelines)', async () => {
    const rules = await loader.loadRules(CommandName.AGENT);
    expect(rules).toContain('TypeScript Code Quality Guidelines');
    expect(rules).not.toContain('Anti-Slop Design & Taste');
    expect(rules).not.toContain('Karpathy Guidelines');
  });

  it('dynamically scopes rules for @PLAN (omits code_generation_guidelines)', async () => {
    const rules = await loader.loadRules(CommandName.PLAN);
    expect(rules).toContain('Plan & Grill Guidelines');
    expect(rules).not.toContain('TypeScript Code Quality Guidelines');
  });

  it('falls back to all rules when command is omitted (backward compatibility)', async () => {
    const rules = await loader.loadRules();
    expect(rules).toContain('TypeScript Code Quality Guidelines');
    expect(rules).toContain('Plan & Grill Guidelines');
  });

  it('contextService loads scoped context for command', async () => {
    const context = await contextService.loadForCommand(CommandName.AGENT, 'test-session-123');
    expect(context.systemRules).toContain('TypeScript Code Quality Guidelines');
    expect(context.systemRules).not.toContain('Karpathy Guidelines');
    expect(context.commandTemplate).toContain('Command: @AGENT');
  });

  it('promptInjector builds 3-layer prompt with clean structure', () => {
    const messages = injector.build3LayerPrompt(
      {
        systemRules: '# System Invariants\nRule 1',
        taskContract: '# Task Contract\nallowed_write_scope: src/auth.ts',
        contextDelta: 'Recon finding: timeout at line 23',
      },
      'Fix session timeout',
    );

    expect(messages.length).toBe(2);
    const systemText = String(messages[0].content);
    expect(systemText).toContain('# System Invariants');
    expect(systemText).toContain('## Task Contract & Command Context');
    expect(systemText).toContain('## Context Delta & Dynamic Memory');
    expect(messages[1].content).toBe('Fix session timeout');
  });

  it('renders prompt templates with variable interpolation', () => {
    const rendered = renderPromptTemplate(REQUIREMENT_ANALYSIS_PROMPT, {
      USER_REQUIREMENT: 'Implement JWT refresh rotation',
      DETECTED_STACK: 'Node.js, Express, TypeScript',
    });

    expect(rendered).toContain('Implement JWT refresh rotation');
    expect(rendered).toContain('Node.js, Express, TypeScript');
    expect(rendered).not.toContain('{{USER_REQUIREMENT}}');
    expect(rendered).not.toContain('{{DETECTED_STACK}}');
  });
});
