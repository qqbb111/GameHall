import { z } from 'zod';

export const gameIds = ['gomoku', 'quoridor', 'twenty-four', 'splendor', 'texas-holdem', 'connect-four', 'reversi', 'dots-and-boxes'] as const;
export type GameId = (typeof gameIds)[number];
const pokerSeat = z.union([
  z.literal(0), z.literal(1), z.literal(2), z.literal(3),
  z.literal(4), z.literal(5), z.literal(6), z.literal(7),
]);
export type PlayerSeat = z.infer<typeof pokerSeat>;
export type RoomStatus = 'waiting' | 'active' | 'paused' | 'finished';

const commandId = z.string().uuid();
const roomCode = z.string().regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
const roomId = z.string().uuid();
// Transport limit is deliberately wider than 16 UTF-16 code units because a
// single visible grapheme (for example a family emoji) can contain many code
// points. The server performs the authoritative 1–16 grapheme validation.
const nickname = z.string().trim().min(1).max(256);

export const createRoomSchema = z.object({
  commandId,
  nickname,
  gameId: z.enum(gameIds),
}).strict();

export const joinRoomSchema = z.object({ commandId, nickname, code: roomCode }).strict();
export const readyRoomSchema = z.object({ commandId, roomId, ready: z.boolean() }).strict();
const versionedRoomSchema = z.object({ commandId, roomId, expectedVersion: z.number().int().nonnegative() }).strict();
export const reopenRoomSchema = versionedRoomSchema;
export const returnToWaitingSchema = versionedRoomSchema;
export const roomPracticeSchema = versionedRoomSchema.extend({ action: z.enum(['enter', 'exit']) });
export const pokerLevels = ['easy', 'normal', 'hard'] as const;
export const setPokerBotSchema = versionedRoomSchema.extend({ seat: pokerSeat, level: z.enum(pokerLevels).nullable() });
export const boardBotGameIds = ['gomoku', 'connect-four', 'reversi', 'dots-and-boxes'] as const;
export type BoardBotGameId = (typeof boardBotGameIds)[number];
export const boardBotLevels = ['easy', 'thoughtful', 'hell'] as const;
export type BoardBotLevel = (typeof boardBotLevels)[number];
export const setBoardBotSchema = versionedRoomSchema.extend({
  seat: z.union([z.literal(0), z.literal(1)]),
  level: z.enum(boardBotLevels).nullable(),
});
const boardSetupSchema = z.object({ starter: z.enum(['human', 'computer']), level: z.enum(boardBotLevels) }).strict();
export type BoardRoomSetup = z.infer<typeof boardSetupSchema>;
export const startRoomSchema = versionedRoomSchema.extend({ boardSetup: boardSetupSchema.optional() });

export function supportsBoardBots(gameId: GameId): gameId is BoardBotGameId {
  return boardBotGameIds.some((supported) => supported === gameId);
}
export const setPokerAdviceSchema = versionedRoomSchema.extend({ enabled: z.boolean() });
export const pokerAdviceSchema = versionedRoomSchema;
export const pokerRestartSchema = z.discriminatedUnion('action', [
  versionedRoomSchema.extend({ action: z.literal('propose'), round: z.number().int().positive() }),
  versionedRoomSchema.extend({ action: z.enum(['approve', 'reject', 'cancel']), proposalId: commandId }),
]);
export const leaveRoomSchema = z.object({ commandId, roomId, waitingVersion: z.number().int().nonnegative().optional() }).strict();
export const syncRoomSchema = z.object({ commandId, roomId }).strict();
export const rematchSchema = z.object({ commandId, roomId, requested: z.boolean() }).strict();
export const roomMessageSchema = z.object({
  messageId: z.string().uuid(),
  roomId,
  // The server performs the authoritative visible-grapheme and safety checks.
  content: z.string().min(1).max(2_000),
}).strict();

export const ROOM_VOICE_MAX_DURATION_MS = 60_000;
export const ROOM_VOICE_MAX_BYTES = 1024 * 1024;
export const ROOM_VOICE_DURATION_HEADER = 'x-gamehall-voice-duration-ms';
export const roomVoiceRequestSchema = z.object({ roomId, messageId: commandId }).strict();
export type RoomVoiceRequest = z.infer<typeof roomVoiceRequestSchema>;

export function roomVoicePath(roomId: string, messageId: string): string {
  return `/api/rooms/${encodeURIComponent(roomId)}/voice-messages/${encodeURIComponent(messageId)}`;
}
const transportActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('drop'), col: z.number().int().min(0).max(6) }).strict(),
  z.object({ type: z.literal('placeDisc'), row: z.number().int().min(0).max(7), col: z.number().int().min(0).max(7) }).strict(),
  z.object({ type: z.literal('drawEdge'), orientation: z.enum(['H', 'V']), row: z.number().int().min(0).max(3), col: z.number().int().min(0).max(3) }).strict(),
  z.object({ type: z.literal('place'), row: z.number().int(), col: z.number().int() }).strict(),
  z.object({ type: z.literal('requestUndo') }).strict(),
  z.object({ type: z.literal('cancelUndo') }).strict(),
  z.object({ type: z.literal('respondUndo'), accept: z.boolean() }).strict(),
  z.object({ type: z.literal('move'), row: z.number().int(), col: z.number().int() }).strict(),
  z.object({ type: z.literal('placeWall'), row: z.number().int(), col: z.number().int(), orientation: z.enum(['H', 'V']) }).strict(),
  z.object({ type: z.literal('submit'), expression: z.string().max(128) }).strict(),
  z.object({ type: z.literal('resign') }).strict(),
  z.object({ type: z.literal('takeTokens'), colors: z.array(z.enum(['white', 'blue', 'green', 'red', 'black'])).min(1).max(3) }).strict(),
  z.object({ type: z.literal('reserve'), source: z.union([
    z.object({ kind: z.literal('market'), tier: z.union([z.literal(1), z.literal(2), z.literal(3)]), cardId: z.string().max(16) }).strict(),
    z.object({ kind: z.literal('deck'), tier: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).strict(),
  ]) }).strict(),
  z.object({ type: z.literal('purchase'), source: z.union([
    z.object({ kind: z.literal('market'), tier: z.union([z.literal(1), z.literal(2), z.literal(3)]), cardId: z.string().max(16) }).strict(),
    z.object({ kind: z.literal('reserved'), cardId: z.string().max(16) }).strict(),
  ]), payment: z.object({ white: z.number().int().min(0).max(10), blue: z.number().int().min(0).max(10), green: z.number().int().min(0).max(10), red: z.number().int().min(0).max(10), black: z.number().int().min(0).max(10), gold: z.number().int().min(0).max(10) }).strict() }).strict(),
  z.object({ type: z.literal('returnTokens'), tokens: z.object({ white: z.number().int().min(0).max(10), blue: z.number().int().min(0).max(10), green: z.number().int().min(0).max(10), red: z.number().int().min(0).max(10), black: z.number().int().min(0).max(10), gold: z.number().int().min(0).max(10) }).strict() }).strict(),
  z.object({ type: z.literal('chooseNoble'), nobleId: z.string().max(16) }).strict(),
  z.object({ type: z.literal('pass') }).strict(),
  z.object({ type: z.literal('fold') }).strict(),
  z.object({ type: z.literal('check') }).strict(),
  z.object({ type: z.literal('call') }).strict(),
  z.object({ type: z.literal('allIn') }).strict(),
  z.object({ type: z.literal('readyNextHand') }).strict(),
  z.object({ type: z.literal('bet'), amount: z.number().int().min(1).max(8_000) }).strict(),
  z.object({ type: z.literal('raise'), amount: z.number().int().min(1).max(8_000) }).strict(),
]);
export const gameActionSchema = z.object({
  actionId: z.string().uuid(),
  roomId,
  expectedVersion: z.number().int().nonnegative(),
  // Keep the transport shape shallow and bounded before the server hashes an
  // idempotency request. Game-specific legality is still checked by game-core.
  action: transportActionSchema,
}).strict();

export type CreateRoomCommand = z.infer<typeof createRoomSchema>;
export type JoinRoomCommand = z.infer<typeof joinRoomSchema>;
export type ReadyRoomCommand = z.infer<typeof readyRoomSchema>;
export type StartRoomCommand = z.infer<typeof startRoomSchema>;
export type ReopenRoomCommand = z.infer<typeof reopenRoomSchema>;
export type ReturnToWaitingCommand = z.infer<typeof returnToWaitingSchema>;
export type RoomPracticeCommand = z.infer<typeof roomPracticeSchema>;
export type PokerRestartCommand = z.infer<typeof pokerRestartSchema>;
export type SetPokerBotCommand = z.infer<typeof setPokerBotSchema>;
export type SetBoardBotCommand = z.infer<typeof setBoardBotSchema>;
export type SetPokerAdviceCommand = z.infer<typeof setPokerAdviceSchema>;
export type PokerAdviceCommand = z.infer<typeof pokerAdviceSchema>;
export type LeaveRoomCommand = z.infer<typeof leaveRoomSchema>;
export type SyncRoomCommand = z.infer<typeof syncRoomSchema>;
export type RematchCommand = z.infer<typeof rematchSchema>;
export type RoomMessageCommand = z.infer<typeof roomMessageSchema>;
export type GameActionCommand = z.infer<typeof gameActionSchema>;

export type RoomMemberView = {
  seat: PlayerSeat;
  nickname: string;
  ready: boolean;
  rematchReady: boolean;
  online: boolean;
  disconnectedAtMs: number | null;
  disconnectDeadlineMs: number | null;
};

export type BoardBotSeat = { seat: 0 | 1; level: BoardBotLevel };
export type PokerRestartView = {
  round: number;
  proposal: { id: string; approvals: PlayerSeat[] } | null;
  notice?: 'declined' | 'cancelled';
};

export type RoomSnapshot = {
  roomId: string;
  code: string;
  gameId: GameId;
  status: RoomStatus;
  version: number;
  hostSeat: PlayerSeat;
  mySeat: PlayerSeat;
  members: RoomMemberView[];
  practiceSeat?: PlayerSeat | null;
  botSeats?: Array<{ seat: PlayerSeat; level: (typeof pokerLevels)[number] }>;
  boardBotSeats?: BoardBotSeat[];
  pokerAdviceEnabled?: boolean;
  pokerRestart?: PokerRestartView;
  pauseReason: 'disconnect' | 'restart' | null;
  restartDeadlineMs: number | null;
  serverTimeMs: number;
};

export type GameSnapshot = {
  roomId: string;
  gameId: GameId;
  version: number;
  status: RoomStatus;
  mySeat: PlayerSeat;
  view: unknown;
  serverTimeMs: number;
};

export type RoomMessage = {
  isMine?: boolean;
  messageId: string;
  roomId: string;
  seat: PlayerSeat;
  nickname: string;
  content: string;
  sentAtMs: number;
  voice?: { durationMs: number };
};

export type CommandError = {
  commandId: string | null;
  event: string;
  code: string;
  message: string;
  retryable: boolean;
  currentVersion?: number;
  roomId?: string;
};

export type CommandAck =
  | { ok: true; roomId?: string; code?: string; version?: number; pokerAdvice?: PokerAdvice; warning?: 'FREQUENT_ROOM_CREATION' }
  | { ok: false; error: CommandError };

export type PokerAdvice = {
  action: { type: 'fold' | 'check' | 'call' | 'allIn' | 'readyNextHand' | 'resign' } | { type: 'bet' | 'raise'; amount: number };
  equity: number;
  potOdds: number;
  samples: number;
  reason: string;
  pots: number;
};

export type ServerToClientEvents = {
  'room:snapshot': (snapshot: RoomSnapshot) => void;
  'game:snapshot': (snapshot: GameSnapshot) => void;
  'presence:update': (snapshot: RoomSnapshot) => void;
  'room:message': (message: RoomMessage) => void;
  'room:message:history': (payload: { roomId: string; messages: RoomMessage[] }) => void;
  'command:error': (error: CommandError) => void;
};

export type ClientToServerEvents = {
  'room:create': (command: CreateRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:join': (command: JoinRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:ready': (command: ReadyRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:start': (command: StartRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:reopen': (command: ReopenRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:return-to-waiting': (command: ReturnToWaitingCommand, ack: (result: CommandAck) => void) => void;
  'room:practice': (command: RoomPracticeCommand, ack: (result: CommandAck) => void) => void;
  'poker:restart': (command: PokerRestartCommand, ack: (result: CommandAck) => void) => void;
  'poker:bot:set': (command: SetPokerBotCommand, ack: (result: CommandAck) => void) => void;
  'room:bot:set': (command: SetBoardBotCommand, ack: (result: CommandAck) => void) => void;
  'poker:advice:set': (command: SetPokerAdviceCommand, ack: (result: CommandAck) => void) => void;
  'poker:advice': (command: PokerAdviceCommand, ack: (result: CommandAck) => void) => void;
  'room:leave': (command: LeaveRoomCommand, ack: (result: CommandAck) => void) => void;
  'room:sync': (command: SyncRoomCommand, ack: (result: CommandAck) => void) => void;
  'game:action': (command: GameActionCommand, ack: (result: CommandAck) => void) => void;
  'game:rematch': (command: RematchCommand, ack: (result: CommandAck) => void) => void;
  'room:message:send': (command: RoomMessageCommand, ack: (result: CommandAck) => void) => void;
};

export type SessionResponse = {
  sessionId: string;
  socketProof: string;
  reconnectableRoomCode: string | null;
};
