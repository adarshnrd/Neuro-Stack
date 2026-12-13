import { CommandName } from '../enums/commandEnum.js';
import { ModelSwitchInfo } from './chatTypes.js';

export interface CommandArgs {
  [key: string]: unknown;
}

export interface CommandExecutionOptions {
  model?: string;
  queryId?: string;
}

export interface ParsedCommand {
  isCommand: boolean;
  command: CommandName | null;
  args: CommandArgs;
  rawMessage: string;
  messageBody: string;
}

export interface CommandResult {
  success: boolean;
  message: string;
  data?: unknown;
  modelSwitch?: ModelSwitchInfo;
}

export interface CommandHandler {
  name: CommandName;
  description: string;
  execute(args: CommandArgs, sessionId: string, options?: CommandExecutionOptions): Promise<CommandResult>;
}
