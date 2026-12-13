export type ChatResponseType = 'ai' | 'system' | 'error';

export interface ModelSwitchInfo {
  switched: boolean;
  originalModel?: string;
  effectiveModel?: string;
  reason?: 'rate_limit' | 'context_limit' | 'model_unavailable' | 'unauthorized';
  message?: string;
}

export interface ChatResult {
  type: ChatResponseType;
  content: string;
  changeSetId?: string;
  changesSummary?: {
    filesAdded: number;
    filesModified: number;
    filesDeleted: number;
  };
  modelSwitch?: ModelSwitchInfo;
}
