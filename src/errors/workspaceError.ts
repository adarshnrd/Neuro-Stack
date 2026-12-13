import { BaseAppError } from './baseError.js';

export class WorkspaceOperationError extends BaseAppError {
  constructor(operation: string, detail: string, context?: Record<string, unknown>) {
    super(`Workspace ${operation} failed: ${detail}`, 'WORKSPACE_OPERATION_ERROR', 400, true, context);
  }
}
