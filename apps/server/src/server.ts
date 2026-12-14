import fs from 'node:fs';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gomokuPositionAt } from '@gamehall/game-core';
import * as cookie from 'cookie';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { Server } from 'socket.io';
import {
  createRoomSchema,
  gameActionSchema,
  joinRoomSchema,
  leaveRoomSchema,
  syncRoomSchema,
  roomMessageSchema,
  roomVoiceRequestSchema,
  ROOM_VOICE_DURATION_HEADER,
  ROOM_VOICE_MAX_BYTES,
  readyRoomSchema,
  startRoomSchema,
  reopenRoomSchema,
  returnToWaitingSchema,
  roomPracticeSchema,
  pokerRestartSchema,
  rematchSchema,
  setPokerBotSchema,
  setBoardBotSchema,
  setPokerAdviceSchema,
  pokerAdviceSchema,
  type ClientToServerEvents,
  type CommandAck,
  type CommandError,
  type ServerToClientEvents,
  type SessionResponse,
} from '@gamehall/protocol';
import { loadConfig, type ServerConfig } from './config';
import { GameHallDatabase } from './database';
import { GomokuOdds, parseSoloGomokuPosition } from './gomoku-odds';
import { RoomService, type GameHallIo, type GameHallSocket, type SocketData } from './room-service';
import { RoomCreationNotices } from './room-creation-notices';
import { hasAudioSignature, parseVoiceDuration, parseVoiceType } from './room-voice';
import { createSessionToken, hashToken, SlidingWindowLimiter, socketProof, verifySocketProof } from './security';

type InterServerEvents = Record<string, never>;
type SessionRow = { id: string; expires_at_ms: number };

const SESSION_COOKIE = 'gamehall_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;
const SOCKET_PROOF_HEADER = 'x-gamehall-socket-proof';

function parseCookieToken(header: string | undefined): string | null {
  if (!header) return null;
  try {
    const token = cookie.parse(header)[SESSION_COOKIE];
    return token?.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function commandError(event: string, commandId: string | null, code: string, message: string, retryable = false): CommandError {
  return { event, commandId, code, message, retryable };
}

export type RunningGameHallServer = {
  url: string;
  port: number;
  close: () => Promise<void>;
  database: GameHallDatabase;
  roomService: RoomService;
};

export function createGameHallServer(configOverrides: Partial<ServerConfig> = {}) {
  const config = loadConfig(configOverrides);
  const database = new GameHallDatabase(config.databasePath);
  const app = express();
  const httpServer = createServer(app);
  const io: GameHallIo = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(httpServer, {
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
    cors: {
      origin(origin, callback) {
        // Engine middleware authenticates every request without an Origin before transport allocation.
        if (origin === undefined || config.allowedOrigins.has(origin)) callback(null, true);
        else callback(new Error('origin not allowed'));
      },
      credentials: true,
    },
  });
  const rapfiDirectory = config.isProduction
    ? path.resolve(config.webDistPath, 'engines/rapfi')
    : fileURLToPath(new URL('../../web/public/engines/rapfi', import.meta.url));
  const roomService = new RoomService(database, io, rapfiDirectory);
  const gomokuOdds = new GomokuOdds(rapfiDirectory);
  const limiter = new SlidingWindowLimiter();
  const creationNotices = new RoomCreationNotices();
  let closing = false;

  function writeRuntimeHeartbeat(nowMs: number): void {
    database.raw.prepare(`
      INSERT INTO server_runtime(singleton, heartbeat_at_ms) VALUES (1, ?)
      ON CONFLICT(singleton) DO UPDATE SET heartbeat_at_ms=excluded.heartbeat_at_ms
    `).run(nowMs);
  }

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  function securityHeaders(upgradeInsecureRequests: boolean) {
    return helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          upgradeInsecureRequests: upgradeInsecureRequests ? [] : null,
        },
      },
    });
  }
  const secureHeaders = securityHeaders(true);
  const plainDevHeaders = securityHeaders(false);
  app.use((request, response, next) => (config.isProduction || request.secure ? secureHeaders : plainDevHeaders)(request, response, next));
  const readJson = express.json({ limit: '8kb' });

  function sessionForToken(token: string | null, nowMs: number): SessionRow | undefined {
    if (!token) return undefined;
    return database.raw.prepare('SELECT id, expires_at_ms FROM guest_sessions WHERE token_hash=? AND expires_at_ms>?')
      .get(hashToken(token), nowMs) as SessionRow | undefined;
  }

  function authorizedSession(origin: string | undefined, cookieHeader: string | undefined, proof: unknown): SessionRow | undefined {
    if (origin !== undefined && !config.allowedOrigins.has(origin)) return undefined;
    const token = parseCookieToken(cookieHeader);
    const session = sessionForToken(token, Date.now());
    if (!token || !session || (origin === undefined && !verifySocketProof(token, session.id, proof))) return undefined;
    return session;
  }

  function requestAddress(headers: IncomingHttpHeaders, remoteAddress: string | undefined): string {
    const forwarded = headers['x-forwarded-for'];
    const text = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    return text?.split(',').at(-1)?.trim() || remoteAddress || 'unknown';
  }

  // Runs on the first Engine.IO GET and on every later polling GET/POST and upgrade.
  // Checking only io.use would leave an unauthenticated Engine transport and SID alive.
  const engineSessionByRequest = new WeakMap<IncomingMessage, string>();
  const engineSessionBySid = new Map<string, string>();
  io.engine.on('connection', (engineSocket) => {
    // Engine.IO exposes the initial request here; only the server records its authenticated identity.
    const sessionId = engineSessionByRequest.get(engineSocket.request);
    if (!sessionId) { engineSocket.close(true); return; }
    const sid = (engineSocket as unknown as { id: string }).id;
    engineSessionBySid.set(sid, sessionId);
    engineSocket.once('close', () => engineSessionBySid.delete(sid));
  });
  io.engine.use((request: IncomingMessage, response: ServerResponse, next: (error?: Error) => void) => {
    const sid = new URL(request.url ?? '', 'http://localhost').searchParams.get('sid');
    const initial = !sid;
    if (initial && !limiter.allow(`socket:${requestAddress(request.headers, request.socket.remoteAddress)}:handshake`, 80, 60_000)) {
      response.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '60' });
      response.end(JSON.stringify({ code: 'RATE_LIMITED' }));
      return;
    }
    const session = authorizedSession(request.headers.origin, request.headers.cookie, request.headers[SOCKET_PROOF_HEADER]);
    if (session && (!sid || engineSessionBySid.get(sid) === session.id)) {
      if (initial) engineSessionByRequest.set(request, session.id);
      return next();
    }
    const code = request.headers.origin !== undefined && !config.allowedOrigins.has(request.headers.origin)
      ? 'ORIGIN_NOT_ALLOWED' : 'SESSION_REQUIRED';
    response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ code }));
  });

  app.get('/healthz', (_request, response) => {
    if (closing) response.status(503).json({ ok: false });
    else response.json({ ok: true });
  });

  app.post('/api/session', readJson, (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const nowMs = Date.now();
    const address = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const perMinute = limiter.allow(`http:${address}:session:minute`, 60, 60_000, nowMs);
    const perHour = limiter.allow(`http:${address}:session:hour`, 500, 60 * 60_000, nowMs);
    if (!perMinute || !perHour) {
      response.setHeader('Retry-After', '60');
      response.status(429).json({ error: 'RATE_LIMITED' });
      return;
    }
    const token = parseCookieToken(request.headers.cookie);
    let session = sessionForToken(token, nowMs);
    let activeToken = token;
    if (!session) {
      activeToken = createSessionToken();
      session = { id: randomUUID(), expires_at_ms: nowMs + SESSION_TTL_MS };
      database.raw.prepare(`
        INSERT INTO guest_sessions(id, token_hash, created_at_ms, last_seen_at_ms, expires_at_ms)
        VALUES (?, ?, ?, ?, ?)
      `).run(session.id, hashToken(activeToken), nowMs, nowMs, session.expires_at_ms);
    } else {
      session.expires_at_ms = nowMs + SESSION_TTL_MS;
      database.raw.prepare('UPDATE guest_sessions SET last_seen_at_ms=?, expires_at_ms=? WHERE id=?')
        .run(nowMs, session.expires_at_ms, session.id);
    }
    response.setHeader('Set-Cookie', cookie.serialize(SESSION_COOKIE, activeToken!, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_MS / 1000,
    }));
    const body: SessionResponse = {
      sessionId: session.id,
      socketProof: socketProof(activeToken!, session.id),
      reconnectableRoomCode: roomService.getReconnectableRoomCode(session.id),
    };
    response.json(body);
  });

  const voiceRoute = '/api/rooms/:roomId/voice-messages/:messageId';
  const readVoiceBody = express.raw({ type: () => true, limit: ROOM_VOICE_MAX_BYTES, inflate: false });

  function voiceSession(request: Request, response: Response) {
    response.setHeader('Cache-Control', 'private, no-store');
    const origin = request.headers.origin;
    if (origin !== undefined && !config.allowedOrigins.has(origin)) {
      response.status(403).json({ error: 'ORIGIN_NOT_ALLOWED' });
      return null;
    }
    const session = authorizedSession(origin, request.headers.cookie, request.get(SOCKET_PROOF_HEADER));
    if (!session) { response.status(401).json({ error: 'SESSION_REQUIRED' }); return null; }
    const write = request.method === 'POST';
    const address = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const allowed = limiter.allow(`http:voice:${write ? 'upload' : 'playback'}:${address}`, write ? 36 : 360, 60_000)
      && limiter.allow(`session:${session.id}:voice:${write ? 'upload' : 'playback'}`, write ? 12 : 180, 60_000);
    if (!allowed) {
      response.setHeader('Retry-After', '60');
      response.status(429).json({ error: 'RATE_LIMITED' });
      return null;
    }
    return session;
  }

  app.post(voiceRoute, async (request, response) => {
    const session = voiceSession(request, response);
    if (!session) return;
    const command = roomVoiceRequestSchema.safeParse(request.params);
    if (!command.success) { response.status(400).json({ error: 'INVALID_VOICE' }); return; }
    if (!roomService.canAccessRoomVoice(session.id, command.data.roomId)) { response.status(404).json({ error: 'ROOM_NOT_FOUND' }); return; }
    const mimeType = parseVoiceType(request.get('content-type'));
    if (!mimeType) { response.status(415).json({ error: 'UNSUPPORTED_VOICE_TYPE' }); return; }
    const durationMs = parseVoiceDuration(request.get(ROOM_VOICE_DURATION_HEADER));
    if (!durationMs) { response.status(400).json({ error: 'INVALID_VOICE_DURATION' }); return; }
    try {
      await new Promise<void>((resolve, reject) => readVoiceBody(request, response, (error: unknown) => error ? reject(error) : resolve()));
    } catch (error) {
      const type = (error as { type?: string })?.type;
      if (type === 'entity.too.large') { response.status(413).json({ error: 'VOICE_TOO_LARGE' }); return; }
      if (type === 'encoding.unsupported') { response.status(415).json({ error: 'UNSUPPORTED_VOICE_TYPE' }); return; }
      if (type === 'request.aborted') return;
      throw error;
    }
    const data: unknown = request.body;
    if (!Buffer.isBuffer(data) || !hasAudioSignature(data, mimeType)) {
      response.status(400).json({ error: 'INVALID_VOICE' }); return;
    }
    if (!authorizedSession(request.headers.origin, request.headers.cookie, request.get(SOCKET_PROOF_HEADER))) {
      response.status(401).json({ error: 'SESSION_REQUIRED' }); return;
    }
    // Membership is checked again at commit time, after receiving the potentially slow HTTP body.
    const result = roomService.sendVoiceMessage(session.id, command.data, { data, mimeType, durationMs });
    if (result.ok) response.status(200).json(result);
    else response.status(result.error.code === 'MESSAGE_ID_REUSED' ? 409 : 404).json({ error: result.error.code });
  });

  app.get(voiceRoute, (request, response) => {
    const session = voiceSession(request, response);
    if (!session) return;
    const command = roomVoiceRequestSchema.safeParse(request.params);
    if (!command.success) { response.status(404).json({ error: 'VOICE_NOT_FOUND' }); return; }
    const voice = roomService.readVoiceMessage(session.id, command.data);
    if (!voice) { response.status(404).json({ error: 'VOICE_NOT_FOUND' }); return; }
    response.type(voice.mimeType).send(Buffer.from(voice.data));
  });

  app.post('/api/practice/gomoku/odds', async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    const origin = request.headers.origin;
    if (origin !== undefined && !config.allowedOrigins.has(origin)) {
      response.status(403).json({ error: 'ORIGIN_NOT_ALLOWED' }); return;
    }
    const session = authorizedSession(origin, request.headers.cookie, request.get(SOCKET_PROOF_HEADER));
    if (!session) { response.status(401).json({ error: 'SESSION_REQUIRED' }); return; }
    const address = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    if (!limiter.allow(`http:${address}:practice:gomoku:odds`, 480, 60_000)
        || !limiter.allow(`session:${session.id}:practice:gomoku:odds`, 180, 60_000)) {
      response.setHeader('Retry-After', '60');
      response.status(429).json({ error: 'RATE_LIMITED' }); return;
    }
    if (!request.is('application/json')) { response.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' }); return; }
    try {
      await new Promise<void>((resolve, reject) => readJson(request, response, (error: unknown) => error ? reject(error) : resolve()));
    } catch (error) {
      const type = (error as { type?: string })?.type;
      if (type === 'request.aborted') return;
      if (type === 'entity.too.large') { response.status(413).json({ error: 'BODY_TOO_LARGE' }); return; }
      if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
        response.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' }); return;
      }
      if (type === 'entity.parse.failed' || type === 'request.size.invalid') {
        response.status(400).json({ error: 'INVALID_POSITION' }); return;
      }
      throw error;
    }
    const state = parseSoloGomokuPosition(request.body);
    if (!state) { response.status(400).json({ error: 'INVALID_POSITION' }); return; }
    try { response.json(await gomokuOdds.evaluate(state)); }
    catch { response.status(503).json({ error: 'EVALUATOR_UNAVAILABLE' }); }
  });

  app.use(readJson);

  app.get('/api/rooms/:roomId/gomoku/odds', async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    const session = sessionForToken(parseCookieToken(request.headers.cookie), Date.now());
    if (!session) { response.status(401).json({ error: 'SESSION_REQUIRED' }); return; }
    const rawPly = request.query.ply;
    if (Object.keys(request.query).some(key => key !== 'ply') || (rawPly !== undefined
        && (typeof rawPly !== 'string' || !/^(0|[1-9]\d{0,2})$/.test(rawPly) || Number(rawPly) > 225))) {
      response.status(400).json({ error: 'INVALID_POSITION' }); return;
    }
    if (!limiter.allow(`session:${session.id}:gomoku:odds`, 180, 60_000)) {
      response.setHeader('Retry-After', '60');
      response.status(429).json({ error: 'RATE_LIMITED' }); return;
    }
    const state = roomService.memberGomokuState(request.params.roomId, session.id);
    if (!state) { response.status(404).json({ error: 'ROOM_NOT_FOUND' }); return; }
    const requested = rawPly === undefined ? state : gomokuPositionAt(state, Number(rawPly));
    if (!requested) { response.status(409).json({ error: 'POSITION_UNAVAILABLE' }); return; }
    try { response.json(await gomokuOdds.evaluate(requested)); }
    catch { response.status(503).json({ error: 'EVALUATOR_UNAVAILABLE' }); }
  });

  io.use((socket, next) => {
    const origin = socket.handshake.headers.origin;
    const session = authorizedSession(origin, socket.handshake.headers.cookie, socket.handshake.auth?.socketProof);
    if (!session) {
      next(new Error(origin !== undefined && !config.allowedOrigins.has(origin) ? 'ORIGIN_NOT_ALLOWED' : 'SESSION_REQUIRED'));
      return;
    }
    socket.data.sessionId = session.id;
    next();
  });

  function emitError(socket: GameHallSocket, ack: CommandAck): void {
    if (!ack.ok) socket.emit('command:error', ack.error);
  }

  function socketAddress(socket: GameHallSocket): string {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    const forwardedText = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    // The app trusts exactly one Render reverse-proxy hop. With append-style
    // X-Forwarded-For, the nearest untrusted address is the rightmost value;
    // taking a client-controlled first value would make the IP bucket spoofable.
    const nearestAddress = forwardedText?.split(',').at(-1)?.trim();
    return nearestAddress || socket.handshake.address || 'unknown';
  }

  function rateLimitAck(socket: GameHallSocket, event: string, limit: number, windowMs: number, message: string): CommandAck | null {
    const sessionAllowed = limiter.allow(`session:${socket.data.sessionId}:${event}`, limit, windowMs);
    const addressAllowed = limiter.allow(`socket:${socketAddress(socket)}:${event}`, Math.max(40, limit * 4), windowMs);
    if (sessionAllowed && addressAllowed) return null;
    return { ok: false, error: commandError(event, null, 'RATE_LIMITED', message, true) };
  }

  function logSocketError(event: string, error: unknown): void {
    console.error(JSON.stringify({
      level: 'error',
      event: 'socket_command_error',
      command: event,
      message: error instanceof Error ? error.message : 'unknown error',
    }));
  }

  function dispatchSocketCommand(
    socket: GameHallSocket,
    event: string,
    callback: unknown,
    operation: () => CommandAck,
  ): void {
    let result: CommandAck;
    try {
      result = operation();
    } catch (error) {
      logSocketError(event, error);
      result = {
        ok: false,
        error: commandError(event, null, 'INTERNAL_ERROR', '服务暂时无法处理该操作，请稍后重试', true),
      };
    }
    if (typeof callback === 'function') (callback as (ack: CommandAck) => void)(result);
    emitError(socket, result);
  }

  io.on('connection', (socket) => {
    try {
      roomService.connect(socket);
    } catch (error) {
      logSocketError('connection', error);
      socket.emit('command:error', commandError('connection', null, 'INTERNAL_ERROR', '恢复房间失败，请重新连接', true));
      socket.disconnect(true);
      return;
    }

    socket.on('room:create', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:create', callback, () => {
        // Guard request floods separately from ordinary navigation between rooms.
        const limited = rateLimitAck(socket, 'room:create', 30, 1_000, '请求过快，请稍后再试');
        if (limited) return limited;
        const parsed = createRoomSchema.safeParse(payload);
        if (!parsed.success) return { ok: false, error: commandError('room:create', null, 'INVALID_PAYLOAD', '创建参数不合法') };
        const result = roomService.createRoom(socket.data.sessionId, parsed.data);
        return result.ok && creationNotices.record(socket.data.sessionId)
          ? { ...result, warning: 'FREQUENT_ROOM_CREATION' } : result;
      });
    });

    socket.on('room:join', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:join', callback, () => {
        const limited = rateLimitAck(socket, 'room:join', 20, 60_000, '邀请码尝试太频繁');
        if (limited) return limited;
        const parsed = joinRoomSchema.safeParse(payload);
        return parsed.success
          ? roomService.joinRoom(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:join', null, 'INVALID_PAYLOAD', '邀请码或昵称格式不合法') };
      });
    });

    socket.on('room:ready', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:ready', callback, () => {
        const limited = rateLimitAck(socket, 'room:ready', 30, 60_000, '准备状态切换太频繁');
        if (limited) return limited;
        const parsed = readyRoomSchema.safeParse(payload);
        return parsed.success
          ? roomService.setReady(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:ready', null, 'INVALID_PAYLOAD', '准备状态不合法') };
      });
    });

    socket.on('room:start', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:start', callback, () => {
        const limited = rateLimitAck(socket, 'room:start', 20, 60_000, '开局请求太频繁');
        if (limited) return limited;
        const parsed = startRoomSchema.safeParse(payload);
        return parsed.success ? roomService.startRoom(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:start', null, 'INVALID_PAYLOAD', '开局参数不合法') };
      });
    });

    socket.on('room:reopen', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:reopen', callback, () => {
        const limited = rateLimitAck(socket, 'room:reopen', 20, 60_000, '重开请求太频繁');
        if (limited) return limited;
        const parsed = reopenRoomSchema.safeParse(payload);
        return parsed.success ? roomService.reopenRoom(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:reopen', null, 'INVALID_PAYLOAD', '重开参数不合法') };
      });
    });

    socket.on('room:return-to-waiting', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:return-to-waiting', callback, () => {
        const limited = rateLimitAck(socket, 'room:return-to-waiting', 20, 60_000, '返回等待房太频繁');
        if (limited) return limited;
        const parsed = returnToWaitingSchema.safeParse(payload);
        return parsed.success ? roomService.returnToWaiting(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:return-to-waiting', null, 'INVALID_PAYLOAD', '返回等待房参数不合法') };
      });
    });

    socket.on('room:practice', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:practice', callback, () => {
        const limited = rateLimitAck(socket, 'room:practice', 30, 60_000, '练习状态切换太频繁');
        if (limited) return limited;
        const parsed = roomPracticeSchema.safeParse(payload);
        return parsed.success ? roomService.setRoomPractice(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:practice', null, 'INVALID_PAYLOAD', '练习参数不合法') };
      });
    });

    socket.on('poker:restart', (payload, callback) => {
      dispatchSocketCommand(socket, 'poker:restart', callback, () => {
        const limited = rateLimitAck(socket, 'poker:restart', 30, 60_000, '重开表决操作太频繁');
        if (limited) return limited;
        const parsed = pokerRestartSchema.safeParse(payload);
        return parsed.success ? roomService.restartPoker(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('poker:restart', null, 'INVALID_PAYLOAD', '重开表决参数不合法') };
      });
    });

    socket.on('poker:bot:set', (payload, callback) => {
      dispatchSocketCommand(socket, 'poker:bot:set', callback, () => {
        const limited = rateLimitAck(socket, 'poker:bot:set', 30, 60_000, '电脑座位调整太频繁');
        if (limited) return limited;
        const parsed = setPokerBotSchema.safeParse(payload);
        return parsed.success ? roomService.setPokerBot(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('poker:bot:set', null, 'INVALID_PAYLOAD', '电脑座位参数不合法') };
      });
    });

    socket.on('room:bot:set', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:bot:set', callback, () => {
        const limited = rateLimitAck(socket, 'room:bot:set', 30, 60_000, '电脑座位调整太频繁');
        if (limited) return limited;
        const parsed = setBoardBotSchema.safeParse(payload);
        return parsed.success ? roomService.setBoardBot(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:bot:set', null, 'INVALID_PAYLOAD', '电脑座位参数不合法') };
      });
    });

    socket.on('poker:advice:set', (payload, callback) => {
      dispatchSocketCommand(socket, 'poker:advice:set', callback, () => {
        const limited = rateLimitAck(socket, 'poker:advice:set', 20, 60_000, '建议设置切换太频繁');
        if (limited) return limited;
        const parsed = setPokerAdviceSchema.safeParse(payload);
        return parsed.success ? roomService.setPokerAdvice(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('poker:advice:set', null, 'INVALID_PAYLOAD', '建议设置不合法') };
      });
    });

    socket.on('poker:advice', (payload, callback) => {
      const event = 'poker:advice';
      const reply = (result: CommandAck) => { if (typeof callback === 'function') callback(result); };
      const limited = rateLimitAck(socket, event, 20, 10_000, '行动建议请求太频繁');
      if (limited) return reply(limited);
      const parsed = pokerAdviceSchema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: commandError(event, null, 'INVALID_PAYLOAD', '建议请求不合法') });
      void roomService.pokerAdvice(socket.data.sessionId, parsed.data).then(reply, (error: unknown) => {
        logSocketError(event, error);
        reply({ ok: false, error: commandError(event, parsed.data.commandId, 'ADVICE_UNAVAILABLE', '行动建议暂时不可用', true) });
      });
    });

    socket.on('room:leave', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:leave', callback, () => {
        const limited = rateLimitAck(socket, 'room:leave', 30, 1_000, '请求过快，请稍后再试');
        if (limited) return limited;
        const parsed = leaveRoomSchema.safeParse(payload);
        return parsed.success
          ? roomService.leaveRoom(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:leave', null, 'INVALID_PAYLOAD', '离开房间参数不合法') };
      });
    });

    socket.on('room:sync', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:sync', callback, () => {
        const limited = rateLimitAck(socket, 'room:sync', 30, 60_000, '房间同步太频繁');
        if (limited) return limited;
        const parsed = syncRoomSchema.safeParse(payload);
        return parsed.success
          ? roomService.syncRoom(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:sync', null, 'INVALID_PAYLOAD', '同步参数不合法') };
      });
    });

    socket.on('game:action', (payload, callback) => {
      dispatchSocketCommand(socket, 'game:action', callback, () => {
        const limited = rateLimitAck(socket, 'game:action', 120, 60_000, '操作太频繁');
        if (limited) return limited;
        const parsed = gameActionSchema.safeParse(payload);
        return parsed.success
          ? roomService.applyGameAction(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('game:action', null, 'INVALID_PAYLOAD', '游戏操作格式不合法') };
      });
    });

    socket.on('game:rematch', (payload, callback) => {
      dispatchSocketCommand(socket, 'game:rematch', callback, () => {
        const limited = rateLimitAck(socket, 'game:rematch', 20, 60_000, '复赛请求太频繁');
        if (limited) return limited;
        const parsed = rematchSchema.safeParse(payload);
        return parsed.success
          ? roomService.requestRematch(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('game:rematch', null, 'INVALID_PAYLOAD', '复赛请求不合法') };
      });
    });

    socket.on('room:message:send', (payload, callback) => {
      dispatchSocketCommand(socket, 'room:message:send', callback, () => {
        const limited = rateLimitAck(socket, 'room:message:send', 12, 10_000, '消息发送太频繁');
        if (limited) return limited;
        const parsed = roomMessageSchema.safeParse(payload);
        return parsed.success
          ? roomService.sendMessage(socket.data.sessionId, parsed.data)
          : { ok: false, error: commandError('room:message:send', null, 'INVALID_MESSAGE', '消息需为 1–100 个可见字符') };
      });
    });

    socket.on('disconnect', () => {
      try {
        roomService.disconnect(socket);
      } catch (error) {
        logSocketError('disconnect', error);
      }
    });
  });

  if (fs.existsSync(config.webDistPath)) {
    const rapfiWorker = path.resolve(config.webDistPath, 'engines/rapfi/worker.js');
    app.use(express.static(config.webDistPath, {
      index: false, maxAge: config.isProduction ? '1h' : 0,
      setHeaders(response, file) {
        if (file === rapfiWorker) {
          response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
        }
      },
    }));
    app.use((request, response, next) => {
      if (request.method !== 'GET' || request.path.startsWith('/api/') || request.path === '/healthz') return next();
      response.sendFile(path.join(config.webDistPath, 'index.html'));
    });
  }

  app.use('/api', (_request, response) => response.status(404).json({ error: 'NOT_FOUND' }));
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    void _next;
    console.error(JSON.stringify({ level: 'error', event: 'http_error', message: error instanceof Error ? error.message : 'unknown error' }));
    response.status(500).json({ error: 'INTERNAL_ERROR' });
  });

  const startupNowMs = Date.now();
  const previousRuntime = database.raw.prepare('SELECT heartbeat_at_ms FROM server_runtime WHERE singleton=1')
    .get() as { heartbeat_at_ms: number } | undefined;
  roomService.recoverAfterRestart(startupNowMs, previousRuntime?.heartbeat_at_ms ?? startupNowMs);
  writeRuntimeHeartbeat(startupNowMs);
  let lastSweepErrorAtMs = 0;
  const sweepTimer = setInterval(() => {
    try {
      roomService.sweep();
    } catch (error) {
      const nowMs = Date.now();
      if (nowMs - lastSweepErrorAtMs >= 5_000) {
        lastSweepErrorAtMs = nowMs;
        logSocketError('room_sweep', error);
      }
    }
  }, 250);
  sweepTimer.unref();
  const limiterTimer = setInterval(() => {
    limiter.sweep();
    creationNotices.sweep();
  }, 60_000);
  limiterTimer.unref();
  let lastHeartbeatErrorAtMs = 0;
  const heartbeatTimer = setInterval(() => {
    try {
      writeRuntimeHeartbeat(Date.now());
    } catch (error) {
      const nowMs = Date.now();
      if (nowMs - lastHeartbeatErrorAtMs >= 5_000) {
        lastHeartbeatErrorAtMs = nowMs;
        logSocketError('runtime_heartbeat', error);
      }
    }
  }, 1_000);
  heartbeatTimer.unref();

  async function start(): Promise<RunningGameHallServer> {
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(config.port, config.host, () => resolve());
    });
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('server did not expose a TCP port');
    const url = `http://127.0.0.1:${address.port}`;
    return {
      url,
      port: address.port,
      database,
      roomService,
      close: async () => {
        if (closing) return;
        closing = true;
        clearInterval(sweepTimer);
        clearInterval(limiterTimer);
        clearInterval(heartbeatTimer);
        await Promise.all([gomokuOdds.close(), roomService.close()]);
        const shutdownNowMs = Date.now();
        roomService.recoverAfterRestart(shutdownNowMs, shutdownNowMs);
        writeRuntimeHeartbeat(shutdownNowMs);
        await new Promise<void>((resolve) => io.close(() => resolve()));
        if ((httpServer as HttpServer).listening) await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        database.close();
      },
    };
  }

  return { app, httpServer, io, database, roomService, start };
}
