import { ChatGroq } from '@langchain/groq';
import { ProviderCredentials } from '../../types/index.js';
import { createChildLogger } from '../../logger/index.js';

const log = createChildLogger('groqProvider');

export interface GroqProviderOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

/**
 * Groq — open-weight models on LPU hardware. Fast and cheap, used for
 * high-frequency roles (summarization, structured verdicts) and as a
 * fallback when other providers are unavailable.
 */
export function createGroqProvider(creds: ProviderCredentials, options: GroqProviderOptions = {}): ChatGroq {
  const modelName = options.model || creds.model;
  log.debug('Instantiating ChatGroq', {
    source: 'groqProvider#createGroqProvider',
    model: modelName,
  });

  return new ChatGroq({
    model: modelName,
    apiKey: creds.apiKey,
    temperature: options.temperature ?? 0.7,
    maxTokens: options.maxTokens ?? 4096,
  });
}
