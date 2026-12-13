import { describe, it, expect, vi } from 'vitest';
import { PlanHandler } from '../src/commands/handlers/planHandler.js';
import { GrillHandler } from '../src/commands/handlers/grillHandler.js';
import { PLAN_USAGE_GUIDE, GRILL_USAGE_GUIDE } from '../src/constants/commandConstants.js';

vi.mock('../src/llm/llmService.js', () => ({
  invokeForRole: vi.fn(async (_role: string, _messages: unknown[], _queryId?: string, preferredModel?: string) => {
    return `Generated markdown response with model: ${preferredModel || 'default'}`;
  }),
  invokeForRoleWithDetails: vi.fn(async (_role: string, _messages: unknown[], _queryId?: string, preferredModel?: string) => ({
    content: `Generated markdown response with model: ${preferredModel || 'default'}`,
  })),
}));

vi.mock('../src/database/sessionRepository.js', () => ({
  findSessionById: vi.fn(async (sessionId: string) => ({
    id: sessionId,
    userId: 'user-1',
    model: 'groq',
  })),
}));

describe('PlanHandler', () => {
  it('returns usage guide when requirement is missing', async () => {
    const handler = new PlanHandler();
    const result = await handler.execute({}, 'test-session');
    expect(result.success).toBe(false);
    expect(result.message).toBe(PLAN_USAGE_GUIDE);
  });

  it('generates an implementation plan when requirement is provided', async () => {
    const handler = new PlanHandler();
    const result = await handler.execute({ requirement: 'Add JWT auth' }, 'test-session');
    expect(result.success).toBe(true);
    expect(result.message).toContain('Generated markdown response with model: groq');
    expect((result.data as { plan: string }).plan).toBeDefined();
  });

  it('prefers explicit execution option model over saved session model', async () => {
    const handler = new PlanHandler();
    const result = await handler.execute(
      { requirement: 'Design queue' },
      'test-session',
      { model: 'qwen/qwen3.8-27b' },
    );
    expect(result.success).toBe(true);
    expect(result.message).toContain('Generated markdown response with model: qwen/qwen3.8-27b');
  });
});

describe('GrillHandler', () => {
  it('returns usage guide when requirement is missing', async () => {
    const handler = new GrillHandler();
    const result = await handler.execute({ requirement: '   ' }, 'test-session');
    expect(result.success).toBe(false);
    expect(result.message).toBe(GRILL_USAGE_GUIDE);
  });

  it('generates clarifying interview questions when requirement is provided', async () => {
    const handler = new GrillHandler();
    const result = await handler.execute({ requirement: 'Support multi-tenancy' }, 'test-session');
    expect(result.success).toBe(true);
    expect(result.message).toContain('Generated markdown response with model: groq');
    expect((result.data as { interview: string }).interview).toBeDefined();
  });
});
