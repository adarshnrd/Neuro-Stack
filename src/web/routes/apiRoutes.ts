import express from 'express';
import { handleChatMessage } from '../../services/chatService.js';
import { commandRegistry } from '../../commands/registry.js';
import { createChildLogger, withQueryId } from '../../logger/index.js';
import { v4 as uuidv4 } from 'uuid';
import { recordExchange } from '../../services/conversationPersistenceService.js';
import {
  createSession as createDbSession,
  listSessionsByUser,
  findSessionById,
  touchSession,
  setSessionTitleIfEmpty,
  setSessionFolder,
  setSessionModel,
} from '../../database/sessionRepository.js';
import { resolveAllowedFolder } from '../../services/workspaceService.js';
import { ValidationError } from '../../errors/validationError.js';
import { DatabaseSchemaError } from '../../errors/databaseError.js';
import { UserRole } from '../../enums/authEnum.js';
import { LLMProvider } from '../../enums/llmEnum.js';
import { config } from '../../config/index.js';
import { getConversationsPaginated } from '../../database/conversationRepository.js';
import { isUuid, truncateText } from '../../utils/stringUtil.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();
const log = createChildLogger('apiRoutes');

/**
 * GET /api/health
 * Health check endpoint for Docker / orchestration.
 */
router.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

const MAX_CHAT_MESSAGE_CHARS = 20_000;
const ALLOWED_WHISPER_MODELS = new Set(['whisper-large-v3-turbo', 'whisper-large-v3']);

// Each chat / voice request costs an LLM call — cap per-client throughput
const chatLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30, name: 'chat' });
const voiceLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 20, name: 'voice' });

/**
 * POST /api/chat
 * Handles sending a chat message, checking for @commands, and returning the AI response.
 * Optional query parameter `queryId` enables request tracing.
 *
 * Auth: relies on authMiddleware mounting req.userId for authenticated sessions.
 * Body: { message: string, sessionId?: string, model?: string }
 */
router.post('/api/chat', chatLimiter, async (req, res) => {
  const queryId = typeof req.query.queryId === 'string' ? req.query.queryId : uuidv4();
  const traceLog = withQueryId(log, queryId);
  const startTime = Date.now();

  try {
    const { message, sessionId, model: requestedModel } = req.body;

    if (!message || typeof message !== 'string') {
      traceLog.warn('Validation failed: Message is required', { source: 'apiRoutes#postChat' });
      res.status(400).json({ type: 'error', content: 'Message is required.' });
      return;
    }
    if (message.length > MAX_CHAT_MESSAGE_CHARS) {
      res.status(413).json({ type: 'error', content: `Message is too long (max ${MAX_CHAT_MESSAGE_CHARS} characters).` });
      return;
    }
    if (sessionId !== undefined && sessionId !== null && typeof sessionId !== 'string') {
      res.status(400).json({ type: 'error', content: 'sessionId must be a string.' });
      return;
    }

    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ type: 'error', content: 'Authentication required.' });
      return;
    }

    let sid = sessionId;
    let sessionModel: string | undefined;

    const requestedModelName =
      typeof requestedModel === 'string' && requestedModel.trim() ? requestedModel.trim() : undefined;

    if (sid) {
      // Never trust a client-supplied session ID — it must belong to the caller
      const session = await findSessionById(sid);
      if (!session || session.userId !== userId) {
        traceLog.warn('Rejected chat for unknown or foreign session', { source: 'apiRoutes#postChat', sessionId: sid });
        res.status(404).json({ type: 'error', content: 'Session not found.' });
        return;
      }
      sessionModel = session.model ?? undefined;
    } else {
      const newSession = await createDbSession(userId);
      sid = newSession.id;
      if (requestedModelName && requestedModelName !== 'auto') {
        await setSessionModel(sid, requestedModelName).catch((err) => {
          traceLog.warn('Failed to persist initial session model', {
            source: 'apiRoutes#postChat',
            sessionId: sid,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    }

    const effectiveModel = requestedModelName || sessionModel;

    traceLog.info('Chat request received', { 
      source: 'apiRoutes#postChat',
      sessionId: sid, 
      messageLength: message.length,
      model: effectiveModel,
      contentType: req.headers['content-type']
    });

    // ── Existing flow — UNTOUCHED ──────────────────────────────────────────────
    const result = await handleChatMessage(message, sid, queryId, { model: effectiveModel });

    const durationMs = Date.now() - startTime;
    traceLog.info('Chat response sent', { 
      source: 'apiRoutes#postChat',
      sessionId: sid,
      responseType: result.type,
      durationMs
    });

    // ── Persist conversation exchange ─────────────────────────────────────────
    // First message names the session. The conditional update only fires while
    // the title is still empty, so concurrent messages cannot clobber it.
    // Awaited so the client sees the title when it refreshes the sidebar.
    await setSessionTitleIfEmpty(sid, truncateText(message, 50));

    // Fire-and-forget: persist conversation rows without blocking the response.
    recordExchange(sid, userId, message, result).catch((err) => {
      traceLog.error('Background persist failed', {
        source: 'apiRoutes#postChat',
        error: err instanceof Error ? err.message : String(err),
      });
    });

    // Touch session timestamp
    touchSession(sid).catch(() => { /* silent */ });

    res.json({ ...result, sessionId: sid });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const errStack = error instanceof Error ? error.stack : undefined;
    traceLog.error('Chat endpoint error', { 
      source: 'apiRoutes#postChat',
      error: errMsg,
      stack: errStack,
    });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

/**
 * GET /api/models
 * Returns the categorized list of available AI models, reasoning engines, and voice models.
 */
router.get('/api/models', (_req, res) => {
  log.debug('Available models list requested', { source: 'apiRoutes#getModels' });

  const hasGroq = !!config.llmProviders.groq?.apiKey;
  const hasNvidia = !!config.llmProviders.nvidia?.apiKey;
  const hasNvidiaUltra = !!config.llmProviders.nvidiaUltra?.apiKey;
  const hasGemini = !!config.llm.apiKey;

  const models = [
    {
      id: 'auto',
      name: '⚡ Auto (Role-based Failover)',
      category: 'Smart Routing',
      provider: 'auto',
      description: 'Automatic failover across Gemini, Groq, and NVIDIA on rate-limits',
      configured: true,
    },
    // Google Gemini
    {
      id: LLMProvider.GEMINI,
      name: `♊ Gemini (${config.llm.model})`,
      category: 'Google Gemini',
      provider: LLMProvider.GEMINI,
      description: 'Google Gemini — high context & reliable tool calling',
      configured: hasGemini,
    },
    // Groq Reasoning & General
    {
      id: 'openai/gpt-oss-120b',
      name: '🧠 GPT-OSS 120B (Groq)',
      category: 'Groq Reasoning & Code',
      provider: LLMProvider.GROQ,
      description: 'OpenAI 120B reasoning model on Groq LPU',
      configured: hasGroq,
    },
    {
      id: 'openai/gpt-oss-20b',
      name: '⚡ GPT-OSS 20B (Groq)',
      category: 'Groq Reasoning & Code',
      provider: LLMProvider.GROQ,
      description: 'Compact 20B reasoning model with ultra-low latency',
      configured: hasGroq,
    },
    {
      id: 'qwen/qwen3.8-27b',
      name: '🌐 Qwen 3.8 27B (Groq)',
      category: 'Groq Reasoning & Code',
      provider: LLMProvider.GROQ,
      description: 'Qwen 27B multimodal code & reasoning model',
      configured: hasGroq,
    },
    ...(config.llmProviders.groq?.model &&
    !['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'].includes(config.llmProviders.groq.model)
      ? [
          {
            id: config.llmProviders.groq.model,
            name: `⚡ ${config.llmProviders.groq.model} (Groq Default)`,
            category: 'Groq Reasoning & Code',
            provider: LLMProvider.GROQ,
            description: 'Configured default Groq inference model',
            configured: hasGroq,
          },
        ]
      : []),
    // NVIDIA NIM Models
    {
      id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      name: '🧠 Nemotron 30B Nano (NVIDIA)',
      category: 'NVIDIA NIM',
      provider: LLMProvider.NVIDIA,
      description: 'NVIDIA Nemotron 30B reasoning model',
      configured: hasNvidia,
    },
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: '⚡ Nemotron 3.5 Lightning 30B (NVIDIA)',
      category: 'NVIDIA NIM',
      provider: LLMProvider.NVIDIA,
      description: 'Ultra-fast low-latency NVIDIA Nemotron 30B',
      configured: hasNvidia,
    },
    {
      id: 'nvidia/nemotron-3.5-bolt-e4b',
      name: '🏎️ Nemotron 3.5 Bolt 4B (NVIDIA)',
      category: 'NVIDIA NIM',
      provider: LLMProvider.NVIDIA,
      description: 'High-throughput compact model for fast code tasks',
      configured: hasNvidia,
    },
    {
      id: 'nvidia/nemotron-3-ultra-550b-a55b',
      name: '🚀 Nemotron Ultra 550B (NVIDIA)',
      category: 'NVIDIA NIM',
      provider: LLMProvider.NVIDIA_ULTRA,
      description: 'NVIDIA Nemotron Ultra 550B deep reasoning',
      configured: hasNvidiaUltra,
    },
  ];

  res.json({ models, defaultModel: 'auto' });
});

/**
 * POST /api/voice/transcribe
 * Transcribes voice audio using Groq Whisper.
 * Body: { audioBase64: string, model?: string }
 */
router.post('/api/voice/transcribe', voiceLimiter, async (req, res) => {
  try {
    const { audioBase64, model: requestedModel } = req.body ?? {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ type: 'error', content: 'audioBase64 is required.' });
      return;
    }

    const whisperModel = typeof requestedModel === 'string' && requestedModel.trim()
      ? requestedModel.trim()
      : 'whisper-large-v3-turbo';
    if (!ALLOWED_WHISPER_MODELS.has(whisperModel)) {
      res.status(400).json({ type: 'error', content: 'Unsupported Whisper model requested.' });
      return;
    }

    const groqKey = config.llmProviders.groq?.apiKey;
    if (!groqKey) {
      res.status(503).json({ type: 'error', content: 'Groq API key is not configured for voice transcription.' });
      return;
    }

    // Handles parameterized MIME headers such as `data:audio/webm;codecs=opus;base64,...`
    const mimeMatch = audioBase64.match(/^data:([^;,]+)(?:;[^,]+)*;base64,/i);
    const rawData = audioBase64.replace(/^data:[^,]+;base64,/i, '');
    const audioBuffer = Buffer.from(rawData, 'base64');
    if (audioBuffer.length === 0) {
      res.status(400).json({ type: 'error', content: 'Audio payload is empty.' });
      return;
    }

    const mimeType = mimeMatch ? mimeMatch[1] : 'audio/webm';
    const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('mp4') ? 'm4a' : 'webm';

    const blob = new Blob([audioBuffer], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `recording.${ext}`);
    formData.append('model', whisperModel);

    const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqKey}` },
      body: formData,
      signal: AbortSignal.timeout(30_000),
    });

    const rawBody = await groqRes.text();
    let data: { text?: string; error?: { message?: string } } = {};
    try {
      data = JSON.parse(rawBody) as { text?: string; error?: { message?: string } };
    } catch {
      // Leave empty so non-JSON error pages surface gracefully below
    }
    if (!groqRes.ok || typeof data.text !== 'string') {
      const errMsg = data.error?.message || 'Voice transcription failed.';
      log.error('Groq voice transcription failed', { source: 'apiRoutes#transcribeVoice', status: groqRes.status, error: errMsg });
      res.status(502).json({ type: 'error', content: errMsg });
      return;
    }

    res.json({ text: data.text.trim(), model: whisperModel });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Voice transcription error', { source: 'apiRoutes#transcribeVoice', error: message });
    res.status(500).json({ type: 'error', content: 'Failed to transcribe voice input.' });
  }
});

/**
 * GET /api/commands
 * Returns the list of available @ commands with descriptions
 */
router.get('/api/commands', (_req, res) => {
  log.debug('Commands list requested', { source: 'apiRoutes#getCommands' });

  // Only advertise commands that actually have a registered handler
  const commands = commandRegistry.listAll().map((handler) => ({
    name: handler.name,
    trigger: `@${handler.name}`,
    description: handler.description,
  }));

  res.json({ commands });
});

// ═══════════════════════════════════════════════════════════════════════════════
//  SESSION & CONVERSATION HISTORY ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/sessions
 * Returns all sessions for the authenticated user, newest first.
 */
router.get('/api/sessions', async (req, res) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ type: 'error', content: 'Authentication required.' });
      return;
    }

    const sessions = await listSessionsByUser(userId);
    res.json({ sessions });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Failed to list sessions', { source: 'apiRoutes#getSessions', error: message });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

/**
 * POST /api/sessions
 * Creates a new session for the authenticated user.
 * Session is persisted immediately (title set later on first message).
 */
router.post('/api/sessions', async (req, res) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ type: 'error', content: 'Authentication required.' });
      return;
    }

    const session = await createDbSession(userId);
    res.status(201).json({ session });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Failed to create session', { source: 'apiRoutes#createSession', error: message });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

/**
 * GET /api/sessions/:sessionId
 * Returns a single session by ID. Only the owner may read it.
 */
router.get('/api/sessions/:sessionId', async (req, res) => {
  try {
    const session = await findSessionById(req.params.sessionId);
    if (!session || session.userId !== req.userId) {
      res.status(404).json({ type: 'error', content: 'Session not found.' });
      return;
    }
    res.json({ session });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Failed to get session', { source: 'apiRoutes#getSession', error: message });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

/**
 * PATCH /api/sessions/:sessionId
 * Body: { folderPath?: string | null, model?: string | null }
 * Binds the session to a local project folder and/or sets the preferred AI model.
 */
router.patch('/api/sessions/:sessionId', async (req, res) => {
  try {
    const { folderPath, model } = req.body ?? {};
    if (folderPath === undefined && model === undefined) {
      res.status(400).json({ type: 'error', content: 'Either folderPath or model is required.' });
      return;
    }

    const session = await findSessionById(req.params.sessionId);
    if (!session || session.userId !== req.userId) {
      res.status(404).json({ type: 'error', content: 'Session not found.' });
      return;
    }

    let updated = session;

    if (folderPath !== undefined) {
      if (req.userRole !== UserRole.ADMIN) {
        res.status(403).json({ type: 'error', content: 'Binding a folder requires admin privileges.' });
        return;
      }
      const resolvedFolder = folderPath === null ? null : resolveAllowedFolder(folderPath);
      updated = await setSessionFolder(session.id, resolvedFolder);
    }

    if (model !== undefined) {
      if (model !== null && (typeof model !== 'string' || !model.trim())) {
        res.status(400).json({ type: 'error', content: 'model must be a non-empty string or null.' });
        return;
      }
      updated = await setSessionModel(session.id, model === null ? null : model.trim());
    }

    res.json({ session: updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof ValidationError || error instanceof DatabaseSchemaError) {
      res.status(error.statusCode).json({ type: 'error', content: message });
      return;
    }
    log.error('Failed to update session', { source: 'apiRoutes#patchSession', error: message });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

/**
 * GET /api/sessions/:sessionId/conversations
 * Paginated conversation history for a session. Only the owner may read it.
 * Query params: cursor (uuid, optional), limit (number, default 10, max 100)
 */
router.get('/api/sessions/:sessionId/conversations', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const cursor = isUuid(req.query.cursor) ? req.query.cursor : undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string || '10', 10) || 10, 1), 100);

    const session = await findSessionById(sessionId);
    if (!session || session.userId !== req.userId) {
      res.status(404).json({ type: 'error', content: 'Session not found.' });
      return;
    }

    const result = await getConversationsPaginated(sessionId, limit, cursor);
    res.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Failed to fetch conversations', {
      source: 'apiRoutes#getConversations',
      error: message,
    });
    res.status(500).json({ type: 'error', content: 'Internal server error.' });
  }
});

export default router;
