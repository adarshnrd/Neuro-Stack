import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import { AddressInfo } from 'net';
import { Server } from 'http';
import { authMiddleware } from '../src/web/middleware/authMiddleware.js';
import loopRoutes from '../src/web/routes/loopRoutes.js';
import reviewRoutes from '../src/web/routes/reviewRoutes.js';
import apiRoutes from '../src/web/routes/apiRoutes.js';
import { AgentHandler } from '../src/commands/handlers/agentHandler.js';
import { UserRole } from '../src/enums/authEnum.js';

const { sessionUserMock, authState } = vi.hoisted(() => ({
  sessionUserMock: {
    userRole: 'user',
  },
  authState: {
    userId: undefined as string | undefined,
    userRole: undefined as string | undefined,
  },
}));

vi.mock('../src/services/authService.js', () => ({
  validateToken: vi.fn(async () => {
    if (authState.userId && authState.userRole) {
      return {
        success: true,
        user: { id: authState.userId, role: authState.userRole },
      };
    }
    return { success: false };
  }),
}));

vi.mock('../src/database/sessionRepository.js', () => ({
  findSessionById: vi.fn(async (sessionId: string) => {
    if (sessionId === 'test-session') {
      return { id: sessionId, userId: 'user-123' };
    }
    return null;
  }),
}));

vi.mock('../src/database/userRepository.js', () => ({
  findUserById: vi.fn(async (userId: string) => {
    if (userId === 'user-123') {
      return { id: userId, role: sessionUserMock.userRole };
    }
    return null;
  }),
}));

describe('Admin gating and Health check', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());

    // Apply real auth middleware
    app.use(authMiddleware);

    app.use(apiRoutes);
    app.use(loopRoutes);
    app.use(reviewRoutes);

    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    authState.userRole = undefined;
    authState.userId = undefined;
    sessionUserMock.userRole = 'user';
  });

  it('GET /api/health returns 200 without a login', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });

  it('rejects non-admin user with 403 on POST /api/loop', async () => {
    authState.userId = 'user-1';
    authState.userRole = UserRole.USER;

    const res = await fetch(`${baseUrl}/api/loop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user-token',
      },
      body: JSON.stringify({ sessionId: 'test-session', requirement: 'Do something' }),
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.content).toMatch(/requires admin privileges/i);
  });

  it('rejects non-admin user with 403 on POST /api/review/:changeSetId/accept', async () => {
    authState.userId = 'user-1';
    authState.userRole = UserRole.USER;

    const res = await fetch(`${baseUrl}/api/review/test-changeset-id/accept`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer user-token',
      },
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.content).toMatch(/requires admin privileges/i);
  });

  it('allows admin user through on POST /api/review/:changeSetId/accept', async () => {
    authState.userId = 'admin-1';
    authState.userRole = UserRole.ADMIN;

    const res = await fetch(`${baseUrl}/api/review/non-existent-changeset/accept`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
      },
    });

    // 404 because changeset doesn't exist, NOT 403
    expect(res.status).toBe(404);
  });

  it('AgentHandler rejects non-admin sessionId with a failure result', async () => {
    sessionUserMock.userRole = UserRole.USER;
    const handler = new AgentHandler();

    const result = await handler.execute({ requirement: 'Write code' }, 'test-session');
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/requires admin privileges/i);
  });
});
