import { BaseAppError } from './baseError.js';

export class AgentLoopError extends BaseAppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'AGENT_LOOP_ERROR', 400, true, context);
  }
}
