import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sessionMocks, llmMock } = vi.hoisted(() => ({
  sessionMocks: {
    setSessionModel: vi.fn(),
    findSessionById: vi.fn(),
  },
  llmMock: {
    invokeLLMWithDetails: vi.fn(),
  },
}));

vi.mock('../src/database/sessionRepository.js', () => ({
  setSessionModel: sessionMocks.setSessionModel,
  findSessionById: sessionMocks.findSessionById,
}));

vi.mock('../src/database/conversationRepository.js', () => ({
  getRecentConversations: vi.fn(async () => []),
}));

vi.mock('../src/llm/llmService.js', () => ({
  invokeLLMWithDetails: llmMock.invokeLLMWithDetails,
}));

import { handleChatMessage } from '../src/services/chatService.js';

describe('chatService failover session model behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves session model and does not overwrite it on failover', async () => {
    llmMock.invokeLLMWithDetails.mockResolvedValueOnce({
      content: 'Response from fallback model',
      modelSwitch: {
        switched: true,
        originalModel: 'gemini',
        effectiveModel: 'groq',
        reason: 'Gemini rate limited (429)',
      },
    });

    const result = await handleChatMessage('Hello', 'session-123');

    expect(result.type).toBe('ai');
    expect(result.content).toBe('Response from fallback model');
    expect(result.modelSwitch).toEqual({
      switched: true,
      originalModel: 'gemini',
      effectiveModel: 'groq',
      reason: 'Gemini rate limited (429)',
    });

    // Finding 14: transient per-call failover must not permanently mutate session model
    expect(sessionMocks.setSessionModel).not.toHaveBeenCalled();
  });
});
