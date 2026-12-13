import fs from 'fs/promises';
import path from 'path';
import { fileExists } from '../utils/fileUtil.js';
import { config } from '../config/index.js';
import { CommandName } from '../enums/commandEnum.js';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('contextLoader');

export class ContextLoader {
  private async readFileSafe(filePath: string): Promise<string> {
    const exists = await fileExists(filePath);
    log.debug('Reading file safe', { source: 'contextLoader#readFileSafe', filePath, exists });
    if (exists) {
      return fs.readFile(filePath, 'utf-8');
    }
    return '';
  }

  /**
   * Loads markdown rules with dynamic scoping based on command/role to prevent token bloat.
   * If command is omitted, falls back to loading all rules for backward compatibility.
   */
  public async loadRules(command?: CommandName | string): Promise<string> {
    log.debug('Loading rules with dynamic scope', { source: 'contextLoader#loadRules', command });
    const systemRules = await this.readFileSafe(path.join(config.context.basePath, 'rules', 'system_rules.md'));
    const antiHallucination = await this.readFileSafe(path.join(config.context.basePath, 'rules', 'anti_hallucination.md'));

    const rules: string[] = [systemRules, antiHallucination];

    if (!command) {
      // Legacy backward-compatibility mode: load all rules
      const planGrillRules = await this.readFileSafe(path.join(config.context.basePath, 'rules', 'plan_and_grill_guidelines.md'));
      const guidelines = await this.readFileSafe(path.join(config.context.basePath, 'agents', 'code_generation_guidelines.md'));
      rules.push(planGrillRules, guidelines);
    } else {
      const normalizedCmd = String(command).toUpperCase();
      // Scoped inclusion: code generation guidelines only for coding and review workflows
      if (normalizedCmd === CommandName.AGENT || normalizedCmd === CommandName.PR_REVIEW) {
        const guidelines = await this.readFileSafe(path.join(config.context.basePath, 'agents', 'code_generation_guidelines.md'));
        rules.push(guidelines);
      }
      // Scoped inclusion: planning/grilling guidelines only for planning commands
      if (normalizedCmd === CommandName.PLAN || normalizedCmd === CommandName.GRILL) {
        const planGrillRules = await this.readFileSafe(path.join(config.context.basePath, 'rules', 'plan_and_grill_guidelines.md'));
        rules.push(planGrillRules);
      }
    }
    
    const assembled = rules.filter(Boolean).join('\n\n');
    log.debug('Rules assembled', { source: 'contextLoader#loadRules', length: assembled.length, command });
    return assembled;
  }

  public async loadCommandTemplate(commandName: string): Promise<string> {
    log.debug('Loading command template', { source: 'contextLoader#loadCommandTemplate', commandName });
    const template = await this.readFileSafe(path.join(config.context.basePath, 'commands', `${commandName.toLowerCase()}.md`));
    return template;
  }

  public async loadLearnedPatterns(): Promise<string> {
    log.debug('Loading learned patterns', { source: 'contextLoader#loadLearnedPatterns' });
    const patterns = await this.readFileSafe(path.join(config.context.basePath, 'memory', 'learned_patterns.md'));
    return patterns;
  }
}
