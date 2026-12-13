import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LLMProvider, ModelRole } from '../enums/index.js';
import { config } from '../config/index.js';
import { createGeminiProvider } from './providers/geminiProvider.js';
import { createGroqProvider } from './providers/groqProvider.js';
import { createNvidiaProvider } from './providers/nvidiaProvider.js';
import { buildRoleChain, ROLE_OPTIONS } from './roleChains.js';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('modelRouter');

export interface RoleModelEntry {
  provider: LLMProvider;
  model: BaseChatModel;
  modelId?: string;
}

// Models are stateless clients — one instance per provider+role+specificModel is reused
const modelCache = new Map<string, BaseChatModel>();

export function availableProviders(): Set<LLMProvider> {
  const available = new Set<LLMProvider>();
  if (config.llm.apiKey) available.add(LLMProvider.GEMINI);
  if (config.llmProviders.groq) available.add(LLMProvider.GROQ);
  if (config.llmProviders.nvidia) available.add(LLMProvider.NVIDIA);
  if (config.llmProviders.nvidiaUltra) available.add(LLMProvider.NVIDIA_ULTRA);
  return available;
}

/**
 * Resolves which provider and concrete model string corresponds to a user's selection.
 */
export function resolveModelProvider(modelSelection: string): { provider: LLMProvider; specificModel?: string } {
  const lower = modelSelection.toLowerCase();

  if (lower === 'gemini' || lower.startsWith('gemini-')) {
    return {
      provider: LLMProvider.GEMINI,
      specificModel: lower === 'gemini' ? undefined : modelSelection,
    };
  }

  if (
    lower === 'groq' ||
    lower.startsWith('qwen/') ||
    lower.startsWith('openai/') ||
    lower.startsWith('meta-llama/') ||
    lower.startsWith('whisper-')
  ) {
    return {
      provider: LLMProvider.GROQ,
      specificModel: lower === 'groq' ? undefined : modelSelection,
    };
  }

  if (lower === 'nvidia_ultra' || lower.includes('ultra-550b') || lower.includes('ultra-253b')) {
    return {
      provider: LLMProvider.NVIDIA_ULTRA,
      specificModel: lower === 'nvidia_ultra' ? undefined : modelSelection,
    };
  }

  if (
    lower === 'nvidia' ||
    lower.startsWith('nvidia/') ||
    lower.startsWith('deepseek') ||
    lower.startsWith('mistral')
  ) {
    return {
      provider: LLMProvider.NVIDIA,
      specificModel: lower === 'nvidia' ? undefined : modelSelection,
    };
  }

  return { provider: LLMProvider.GEMINI };
}

function instantiate(provider: LLMProvider, role: ModelRole, specificModel?: string): BaseChatModel {
  const opts = ROLE_OPTIONS[role];
  switch (provider) {
    case LLMProvider.GEMINI:
      return createGeminiProvider(
        specificModel ? { ...config.llm, model: specificModel } : config.llm,
        { temperature: opts.temperature },
      );
    case LLMProvider.GROQ:
      if (!config.llmProviders.groq) {
        throw new Error('Groq provider credentials not configured');
      }
      return createGroqProvider(config.llmProviders.groq, {
        temperature: opts.temperature,
        model: specificModel,
      });
    case LLMProvider.NVIDIA:
      if (!config.llmProviders.nvidia) {
        throw new Error('NVIDIA provider credentials not configured');
      }
      return createNvidiaProvider(config.llmProviders.nvidia, {
        temperature: opts.temperature,
        enableThinking: opts.enableThinking,
        model: specificModel,
      });
    case LLMProvider.NVIDIA_ULTRA:
      if (!config.llmProviders.nvidiaUltra) {
        throw new Error('NVIDIA Ultra provider credentials not configured');
      }
      return createNvidiaProvider(config.llmProviders.nvidiaUltra, {
        temperature: opts.temperature,
        enableThinking: opts.enableThinking,
        model: specificModel,
      });
    default:
      throw new Error(`Provider not implemented: ${provider}`);
  }
}

export function getModel(provider: LLMProvider, role: ModelRole, specificModel?: string): BaseChatModel {
  const key = `${provider}:${role}:${specificModel || 'default'}`;
  let model = modelCache.get(key);
  if (!model) {
    model = instantiate(provider, role, specificModel);
    modelCache.set(key, model);
  }
  return model;
}

function defaultModelIdForProvider(provider: LLMProvider): string {
  switch (provider) {
    case LLMProvider.GEMINI:
      return LLMProvider.GEMINI;
    case LLMProvider.GROQ:
      return config.llmProviders.groq?.model || provider;
    case LLMProvider.NVIDIA:
      return config.llmProviders.nvidia?.model || provider;
    case LLMProvider.NVIDIA_ULTRA:
      return config.llmProviders.nvidiaUltra?.model || provider;
    default:
      return provider;
  }
}

/**
 * Returns the ordered list of instantiated models for a role.
 * If a `preferredModel` is specified (e.g. 'qwen/qwen3.8-27b' or 'openai/gpt-oss-120b'),
 * that model is prioritized first, with the standard role chain following as fallback.
 */
export function resolveRoleChain(role: ModelRole, preferredModel?: string): RoleModelEntry[] {
  const available = availableProviders();
  const defaultProviders = buildRoleChain(role, available);

  if (defaultProviders.length === 0) {
    log.error('No provider configured for role', { source: 'modelRouter#resolveRoleChain', role });
    throw new Error(`No configured provider available for role: ${role}`);
  }

  if (preferredModel && preferredModel !== 'auto') {
    const { provider, specificModel } = resolveModelProvider(preferredModel);
    if (available.has(provider)) {
      const preferredEntry: RoleModelEntry = {
        provider,
        model: getModel(provider, role, specificModel),
        modelId: specificModel || defaultModelIdForProvider(provider),
      };

      const fallbackEntries = defaultProviders
        .filter((p) => p !== provider)
        .map((p) => ({ provider: p, model: getModel(p, role), modelId: defaultModelIdForProvider(p) }));

      return [preferredEntry, ...fallbackEntries];
    }
  }

  return defaultProviders.map((provider) => ({
    provider,
    model: getModel(provider, role),
    modelId: defaultModelIdForProvider(provider),
  }));
}
