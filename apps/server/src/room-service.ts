import { randomInt, randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import type { Server } from 'socket.io';
import {
  drawSolvableCards,
  connectFourDefinition,
  reversiDefinition,
  dotsAndBoxesDefinition,
  expireTwentyFourRound,
  createGomokuRoomState,
  expireGomokuTurn,
  GOMOKU_TURN_MS,
  gomokuRoomState,
  gomokuDefinition,
  otherPlayer,
  requireBinaryPlayer,
  quoridorDefinition,
  splendorDefinition,
  texasHoldemDefinition,
  TEXAS_HOLDEM_SEATS,
  applyTexasHoldemAction,
  observePokerTurn,
  fallbackPokerAction,
  abortSplendorState,
  type PokerSeat,
  type PokerDecision,
  type PokerLevel,
  type PokerObservation,
  type TexasHoldemAction,
  startNextTwentyFourRound,
  twentyFourDefinition,
  type ApplyResult,
  type GameResult,
  type ConnectFourState,
  type ReversiState,
  type DotsAndBoxesState,
  type GomokuState,
  type Player,
  type QuoridorState,
  type SplendorSeat,
  type SplendorState,
  type SplendorResult,
  type TwentyFourState,
  type TexasHoldemResult,
  type TexasHoldemState,
  type SoloAction,
  type SoloState,
} from '@gamehall/game-core';
import { supportsBoardBots } from '@gamehall/protocol';
import type {
  BoardBotSeat,
  ClientToServerEvents,
  CommandAck,
  CommandError,
  CreateRoomCommand,
  GameActionCommand,
  GameId,
  GameSnapshot,
  JoinRoomCommand,
  LeaveRoomCommand,
  PlayerSeat,
  ReadyRoomCommand,
  PokerAdviceCommand,
  PokerRestartCommand,
  PokerRestartView,
  SetPokerAdviceCommand,
  SetPokerBotCommand,
  SetBoardBotCommand,
  ReopenRoomCommand,
  ReturnToWaitingCommand,
  RoomPracticeCommand,
  RematchCommand,
  RoomMessage,
  RoomMessageCommand,
  RoomVoiceRequest,
  RoomSnapshot,
  ServerToClientEvents,
  StartRoomCommand,
  SyncRoomCommand,
} from '@gamehall/protocol';
import type { GameHallDatabase } from './database';
import { BoardBotEvaluator } from './board-bot-evaluator';
import { PokerEvaluator } from './poker-evaluator';
import type { StoredVoice, VoiceType } from './room-voice';
import { normalizeNickname, normalizeRoomMessage, requestHash } from './security';

type InterServerEvents = Record<string, never>;
export type SocketData = { sessionId: string };
export type GameHallIo = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
export type GameHallSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

type RoomRow = {
  id: string;
  code: string;
  game_id: GameId;
  status: 'waiting' | 'active' | 'paused' | 'finished';
  version: number;
  round_no: number;
  state_schema_version: number;
  state_json: string | null;
  pause_reason: 'disconnect' | 'restart' | null;
  paused_remaining_ms: number | null;
  restart_deadline_ms: number | null;
  next_round_at_ms: number | null;
  finish_reason: string | null;
  host_seat: PlayerSeat;
  created_at_ms: number;
  last_activity_ms: number;
  cleanup_at_ms: number;
  poker_advice_enabled: number;
  poker_restart_json: string | null;
  practice_seat: PlayerSeat | null;
};

type MemberRow = {
  room_id: string;
  seat: PlayerSeat;
  session_id: string;
  nickname: string;
  nickname_key: string;
  ready: number;
  rematch_ready: number;
  joined_at_ms: number;
  disconnected_at_ms: number | null;
  disconnect_deadline_ms: number | null;
  disconnect_order: number | null;
  restart_rejoined_at_ms: number | null;
};

type GameState = GomokuState | ConnectFourState | ReversiState | DotsAndBoxesState | QuoridorState | TwentyFourState | SplendorState | TexasHoldemState;
type BotSeat = { seat: PokerSeat; level: PokerLevel };
type PokerBotJob = {
  round: number;
  hand: number;
  sequence: number;
  phase: TexasHoldemState['phase'];
  seat: PokerSeat;
  timer: NodeJS.Timeout;
};
type BoardBotJob = { version: number; seat: Player; timer: NodeJS.Timeout; controller: AbortController };

function matchesPokerBotJob(room: RoomRow, state: TexasHoldemState, job: PokerBotJob, seat: PokerSeat | undefined): boolean {
  return job.round === room.round_no && job.hand === state.handNumber && job.sequence === state.actionSequence
    && job.phase === state.phase && job.seat === seat;
}

function canRestartPoker(state: GameState | null, members: readonly MemberRow[]): boolean {
  if (state?.kind !== 'texas-holdem' || state.result?.type === 'aborted' || !members.length) return false;
  return members.every(({ seat }) => state.players.some((player) => player.seat === seat && player.eliminated));
}

function storedPokerRestart(room: RoomRow): PokerRestartView | null {
  if (!room.poker_restart_json) return null;
  const vote = JSON.parse(room.poker_restart_json) as PokerRestartView;
  return vote.round === room.round_no ? vote : null;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WAITING_TTL_MS = 2 * 60 * 60_000;
const FINISHED_TTL_MS = 30 * 60_000;
const FINISHED_POKER_RESTART_VOTE = `(r.game_id='texas-holdem' AND r.status='finished'
  AND json_extract(r.poker_restart_json, '$.round') IS r.round_no
  AND json_type(r.poker_restart_json, '$.proposal') IS 'object')`;
const DISCONNECT_GRACE_MS = 60_000;
const RESTART_GRACE_MS = 10 * 60_000;
const REVEAL_MS = 4_000;

function errorAck(event: string, commandId: string | null, code: string, message: string, retryable = false, currentVersion?: number): CommandAck {
  const error: CommandError = { event, commandId, code, message, retryable };
  if (currentVersion !== undefined) error.currentVersion = currentVersion;
  return { ok: false, error };
}

function practiceLocked(event: string, commandId: string): CommandAck {
  return errorAck(event, commandId, 'ROOM_IN_PRACTICE', '房内有人正在本地练习，返回等待房后可继续');
}

function gameRandom(): number {
  return randomInt(0x1_0000_0000) / 0x1_0000_0000;
}

function createRoomCode(): string {
  let result = '';
  for (let index = 0; index < 6; index += 1) result += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  return result;
}

function isBoardBotState(state: GameState | null): state is SoloState {
  return state !== null && supportsBoardBots(state.kind);
}

function nextBoardBot(state: SoloState, bots: BoardBotSeat[]): BoardBotSeat | undefined {
  if (state.phase !== 'playing') return undefined;
  const actor = state.kind === 'gomoku' && state.undoRequest ? otherPlayer(state.undoRequest.requestedBy) : state.turn;
  return bots.find(({ seat }) => seat === actor);
}

function parseGameState(room: RoomRow): GameState | null {
  if (!room.state_json) return null;
  const currentSchemaVersion = gameStateSchemaVersion(room.game_id);
  if (room.state_schema_version > currentSchemaVersion) throw new Error(`unsupported ${room.game_id} state schema`);
  if (room.game_id === 'gomoku') return gomokuRoomState(gomokuDefinition.deserialize(room.state_json));
  if (room.game_id === 'connect-four') return connectFourDefinition.deserialize(room.state_json);
  if (room.game_id === 'reversi') return reversiDefinition.deserialize(room.state_json);
  if (room.game_id === 'dots-and-boxes') return dotsAndBoxesDefinition.deserialize(room.state_json);
  if (room.game_id === 'quoridor') return quoridorDefinition.deserialize(room.state_json);
  if (room.game_id === 'splendor') return splendorDefinition.deserialize(room.state_json);
  if (room.game_id === 'texas-holdem') return texasHoldemDefinition.deserialize(room.state_json);
  const state = twentyFourDefinition.deserialize(room.state_json);
  if (room.state_schema_version >= 2 || state.phase !== 'finished') return state;
  if (room.finish_reason === 'restart_timeout') return { ...state, winner: null, finishReason: 'restart_timeout' };
  if (room.finish_reason === 'disconnect_forfeit') return { ...state, finishReason: 'disconnect' };
  if (room.finish_reason === 'left_room') return { ...state, finishReason: 'leave' };
  if (state.winner !== null && state.scores[state.winner] < 5) return { ...state, finishReason: 'resign' };
  return state;
}

function gameStateSchemaVersion(gameId: GameId): number {
  if (gameId === 'gomoku') return gomokuDefinition.stateSchemaVersion;
  if (gameId === 'connect-four') return connectFourDefinition.stateSchemaVersion;
  if (gameId === 'reversi') return reversiDefinition.stateSchemaVersion;
  if (gameId === 'dots-and-boxes') return dotsAndBoxesDefinition.stateSchemaVersion;
  if (gameId === 'quoridor') return quoridorDefinition.stateSchemaVersion;
  if (gameId === 'splendor') return splendorDefinition.stateSchemaVersion;
  if (gameId === 'texas-holdem') return texasHoldemDefinition.stateSchemaVersion;
  return twentyFourDefinition.stateSchemaVersion;
}

function serializeGameState(state: GameState): string {
  if (state.kind === 'gomoku') return gomokuDefinition.serialize(state);
  if (state.kind === 'connect-four') return connectFourDefinition.serialize(state);
  if (state.kind === 'reversi') return reversiDefinition.serialize(state);
  if (state.kind === 'dots-and-boxes') return dotsAndBoxesDefinition.serialize(state);
  if (state.kind === 'quoridor') return quoridorDefinition.serialize(state);
  if (state.kind === 'splendor') return splendorDefinition.serialize(state);
  if (state.kind === 'texas-holdem') return texasHoldemDefinition.serialize(state);
  return twentyFourDefinition.serialize(state);
}

function roomCapacity(gameId: GameId): number {
  if (gameId === 'texas-holdem') return TEXAS_HOLDEM_SEATS.length;
  return gameId === 'splendor' ? 4 : 2;
}

function createInitialGame(gameId: GameId, nowMs: number, role?: Player, seats?: PlayerSeat[]): GameState {
  if (gameId === 'gomoku') return createGomokuRoomState(role ?? randomInt(2) as Player, nowMs);
  if (gameId === 'connect-four') return connectFourDefinition.initialize(role ?? randomInt(2) as Player);
  if (gameId === 'reversi') return reversiDefinition.initialize(role ?? randomInt(2) as Player);
  if (gameId === 'dots-and-boxes') return dotsAndBoxesDefinition.initialize(role ?? randomInt(2) as Player);
  if (gameId === 'quoridor') return quoridorDefinition.initialize(role ?? randomInt(2) as Player);
  if (gameId === 'splendor') {
    const splendorSeats = (seats ?? [0, 1]) as SplendorSeat[];
    return splendorDefinition.initialize({ playerCount: splendorSeats.length as 2 | 3 | 4, seats: splendorSeats, rng: gameRandom });
  }
  if (gameId === 'texas-holdem') {
    return texasHoldemDefinition.initialize({ seats: seats ?? [0, 1], rng: gameRandom });
  }
  const round = drawSolvableCards(gameRandom);
  return twentyFourDefinition.initialize({ cards: round.cards, canonicalSolution: round.solution, nowMs });
}

function gameResult(state: GameState): GameResult | SplendorResult | TexasHoldemResult | null {
  if (state.kind === 'gomoku') return gomokuDefinition.result(state);
  if (state.kind === 'connect-four') return connectFourDefinition.result(state);
  if (state.kind === 'reversi') return reversiDefinition.result(state);
  if (state.kind === 'dots-and-boxes') return dotsAndBoxesDefinition.result(state);
  if (state.kind === 'quoridor') return quoridorDefinition.result(state);
  if (state.kind === 'splendor') return splendorDefinition.result(state);
  if (state.kind === 'texas-holdem') return texasHoldemDefinition.result(state);
  return twentyFourDefinition.result(state);
}

function viewForPlayer(state: GameState, player: PlayerSeat, nowMs: number, pausedRemainingMs: number | null = null): unknown {
  if (state.kind === 'gomoku') return pausedRemainingMs !== null
    ? { ...state, deadlineAtMs: nowMs + pausedRemainingMs } : state;
  if (state.kind === 'connect-four') return connectFourDefinition.viewFor(state, requireBinaryPlayer(player), nowMs);
  if (state.kind === 'reversi') return reversiDefinition.viewFor(state, requireBinaryPlayer(player), nowMs);
  if (state.kind === 'dots-and-boxes') return dotsAndBoxesDefinition.viewFor(state, requireBinaryPlayer(player), nowMs);
  if (state.kind === 'quoridor') return quoridorDefinition.viewFor(state, requireBinaryPlayer(player), nowMs);
  if (state.kind === 'splendor') {
    if (player > 3) throw new Error('splendor room contains invalid seat');
    return splendorDefinition.viewFor(state, player as SplendorSeat, nowMs);
  }
  if (state.kind === 'texas-holdem') return texasHoldemDefinition.viewFor(state, player, nowMs);
  const view = twentyFourDefinition.viewFor(state, requireBinaryPlayer(player), nowMs);
  // A paused timed round publishes a synthetic deadline anchored to this
  // snapshot. The client can freeze that server-time anchor until play resumes
  // without exposing a private persistence field in the shared room protocol.
  return pausedRemainingMs !== null && view.phase === 'answering'
    ? { ...view, deadlineAtMs: nowMs + pausedRemainingMs }
    : view;
}

function validateAndAdvance(state: GameState, actor: PlayerSeat, input: unknown, nowMs: number):
  | { ok: true; result: ApplyResult<GameState> }
  | { ok: false; message: string } {
  if (state.kind === 'gomoku') {
    if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
    const validation = gomokuDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: gomokuDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'connect-four') {
    if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
    const validation = connectFourDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: connectFourDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'reversi') {
    if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
    const validation = reversiDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: reversiDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'dots-and-boxes') {
    if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
    const validation = dotsAndBoxesDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: dotsAndBoxesDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'quoridor') {
    if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
    const validation = quoridorDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: quoridorDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'splendor') {
    if (actor > 3) return { ok: false, message: '璀璨宝石不支持此座位' };
    const validation = splendorDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: splendorDefinition.advance(state, actor as SplendorSeat, validation.action, nowMs) }
      : validation;
  }
  if (state.kind === 'texas-holdem') {
    const validation = texasHoldemDefinition.validateAction(input);
    return validation.ok
      ? { ok: true, result: applyTexasHoldemAction(state, actor, validation.action, gameRandom) }
      : validation;
  }
  if (actor > 1) return { ok: false, message: '双人游戏不支持此座位' };
  const validation = twentyFourDefinition.validateAction(input);
  return validation.ok
    ? { ok: true, result: twentyFourDefinition.advance(state, requireBinaryPlayer(actor), validation.action, nowMs) }
    : validation;
}

function finishStateByForfeit(state: GameState, loser: PlayerSeat, reason: 'disconnect' | 'leave'): GameState {
  if (state.kind === 'splendor') return abortSplendorState(state, reason);
  if (state.kind === 'texas-holdem') return { ...state, phase: 'finished', turn: null, result: { type: 'aborted', reason } };
  if (loser > 1) throw new Error('binary game contains invalid seat');
  const winner = otherPlayer(requireBinaryPlayer(loser));
  if (state.kind === 'gomoku') return { ...state, phase: 'finished', deadlineAtMs: null, undoRequest: null, result: { type: 'win', winner, reason } };
  if (state.kind === 'twenty-four') return { ...state, phase: 'finished', winner, finishReason: reason };
  return { ...state, phase: 'finished', result: { type: 'win', winner, reason } };
}

function finishStateAfterRestartTimeout(state: GameState): GameState {
  if (state.kind === 'gomoku') return { ...state, phase: 'finished', deadlineAtMs: null, undoRequest: null, result: { type: 'draw' } };
  if (state.kind === 'splendor') return abortSplendorState(state, 'restart_timeout');
  if (state.kind === 'texas-holdem') return { ...state, phase: 'finished', turn: null, result: { type: 'aborted', reason: 'restart_timeout' } };
  if (state.kind === 'twenty-four') return { ...state, phase: 'finished', winner: null, finishReason: 'restart_timeout' };
  return { ...state, phase: 'finished', result: { type: 'draw' } };
}

export class RoomService {
  private readonly connections = new Map<string, Set<string>>();
  private readonly pokerEvaluator = new PokerEvaluator();
  private readonly pokerBots = new Map<string, PokerBotJob>();
  private readonly boardEvaluator: BoardBotEvaluator;
  private readonly boardBots = new Map<string, BoardBotJob>();
  private readonly pendingAdvice = new Map<string, { hash: string; promise: Promise<CommandAck> }>();
  private closed = false;

  constructor(private readonly database: GameHallDatabase, private readonly io: GameHallIo, rapfiDirectory: string) {
    this.boardEvaluator = new BoardBotEvaluator(rapfiDirectory);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const roomId of this.pokerBots.keys()) this.cancelPokerBot(roomId);
    for (const roomId of this.boardBots.keys()) this.cancelBoardBot(roomId);
    await Promise.all([this.pokerEvaluator.close(), this.boardEvaluator.close()]);
    await Promise.allSettled([...this.pendingAdvice.values()].map(({ promise }) => promise));
  }

  recoverAfterRestart(nowMs = Date.now(), lastKnownRunningAtMs = nowMs): void {
    for (const roomId of this.pokerBots.keys()) this.cancelPokerBot(roomId);
    for (const roomId of this.boardBots.keys()) this.cancelBoardBot(roomId);
    this.database.transaction(() => {
      // A practice room uses the ordinary idle timeout from the time its owner goes offline.
      const practiceOwners = this.database.raw.prepare(`
        SELECT r.id, m.seat FROM rooms r JOIN room_members m ON m.room_id=r.id AND m.seat=r.practice_seat
        WHERE r.status='waiting' AND m.disconnected_at_ms IS NULL
      `).all() as Array<{ id: string; seat: PlayerSeat }>;
      for (const { id, seat } of practiceOwners) {
        this.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=MAX(cleanup_at_ms, ?) WHERE id=?')
          .run(lastKnownRunningAtMs + WAITING_TTL_MS, id);
        this.database.raw.prepare('UPDATE room_members SET disconnected_at_ms=? WHERE room_id=? AND seat=?')
          .run(lastKnownRunningAtMs, id, seat);
      }
      const rooms = this.database.raw.prepare("SELECT * FROM rooms WHERE status IN ('active', 'paused')").all() as RoomRow[];
      for (const room of rooms) {
        const state = parseGameState(room);
        let remaining = room.paused_remaining_ms;
        if (state?.kind === 'gomoku') {
          if (this.finishExpiredGomoku(room, state, nowMs, lastKnownRunningAtMs)) continue;
          if (room.status === 'active' && state.deadlineAtMs != null) {
            remaining = Math.min(GOMOKU_TURN_MS, state.deadlineAtMs - lastKnownRunningAtMs);
          }
          remaining ??= GOMOKU_TURN_MS;
        }
        if (room.status === 'active' && room.pause_reason !== 'restart' && state?.kind === 'twenty-four') {
          // The persisted process heartbeat is the last instant the timer was
          // definitely running. Downtime is not charged, while elapsed play
          // before a hard crash is never reset to a fresh 30-second window.
          if (state.phase === 'answering') remaining = Math.max(0, state.deadlineAtMs - lastKnownRunningAtMs);
          if (state.phase === 'revealing') {
            remaining = Math.max(0, (room.next_round_at_ms ?? lastKnownRunningAtMs) - lastKnownRunningAtMs);
          }
        }
        this.database.raw.prepare(`
          UPDATE rooms
          SET status='paused', pause_reason='restart', restart_deadline_ms=?, paused_remaining_ms=?,
              next_round_at_ms=NULL, version=version+1, last_activity_ms=?
          WHERE id=?
        `).run(nowMs + RESTART_GRACE_MS, remaining, nowMs, room.id);
        this.database.raw.prepare(`
          UPDATE room_members
          SET disconnected_at_ms=?, disconnect_deadline_ms=NULL, disconnect_order=NULL, restart_rejoined_at_ms=NULL
          WHERE room_id=?
        `).run(nowMs, room.id);
      }
    });
  }

  memberGomokuState(roomId: string, sessionId: string): GomokuState | null {
    if (!this.getMember(roomId, sessionId)) return null;
    const room = this.getRoom(roomId);
    if (room?.game_id !== 'gomoku' || (room.status === 'finished' && room.cleanup_at_ms <= Date.now())) return null;
    const state = parseGameState(room);
    return state?.kind === 'gomoku' ? state : null;
  }

  getReconnectableRoomCode(sessionId: string, nowMs = Date.now()): string | null {
    const row = this.database.raw.prepare(`
      SELECT r.code
      FROM rooms r JOIN room_members m ON m.room_id=r.id
      WHERE m.session_id=? AND (r.status IN ('waiting', 'active', 'paused') OR r.cleanup_at_ms>? OR ${FINISHED_POKER_RESTART_VOTE})
      ORDER BY CASE WHEN r.status IN ('waiting', 'active', 'paused') OR ${FINISHED_POKER_RESTART_VOTE} THEN 0 ELSE 1 END,
        r.last_activity_ms DESC, r.id DESC LIMIT 1
    `).get(sessionId, nowMs) as { code: string } | undefined;
    return row?.code ?? null;
  }

  connect(socket: GameHallSocket): void {
    const sessionId = socket.data.sessionId;
    const sockets = this.connections.get(sessionId) ?? new Set<string>();
    const wasOffline = sockets.size === 0;
    const nowMs = Date.now();
    const memberships = this.database.raw.prepare(`
      SELECT r.id FROM rooms r JOIN room_members m ON m.room_id=r.id
      WHERE m.session_id=? AND (r.status IN ('waiting', 'active', 'paused') OR r.cleanup_at_ms>? OR ${FINISHED_POKER_RESTART_VOTE})
    `).all(sessionId, nowMs) as Array<{ id: string }>;
    // Resolve an expired grace period while the session is still considered
    // offline. Adding this socket first would let a late reconnect bypass the
    // 60-second forfeit check in resolveExpiredDisconnect().
    if (wasOffline) {
      for (const membership of memberships) {
        this.resolveExpiredDisconnect(membership.id, nowMs);
        this.resolveExpiredRestart(membership.id, nowMs);
      }
    }
    sockets.add(socket.id);
    this.connections.set(sessionId, sockets);

    const selected = this.database.raw.prepare(`
      SELECT r.id FROM rooms r JOIN room_members m ON m.room_id=r.id
      WHERE m.session_id=? AND (r.status IN ('waiting', 'active', 'paused') OR r.cleanup_at_ms>? OR ${FINISHED_POKER_RESTART_VOTE})
      ORDER BY CASE WHEN r.status IN ('waiting', 'active', 'paused') OR ${FINISHED_POKER_RESTART_VOTE} THEN 0 ELSE 1 END,
        r.last_activity_ms DESC, r.id DESC LIMIT 1
    `).get(sessionId, nowMs) as { id: string } | undefined;
    if (!selected) return;
    void socket.join(selected.id);
    if (wasOffline) {
      this.handleReconnect(sessionId, selected.id, nowMs);
    }
    if (this.transferMultiplayerHost(selected.id)) this.database.raw.prepare('UPDATE rooms SET version=version+1 WHERE id=?').run(selected.id);
    this.emitSnapshots(selected.id);
    this.emitMessageHistoryToSession(selected.id, sessionId);
  }

  syncRoom(sessionId: string, command: SyncRoomCommand): CommandAck {
    const room = this.getRoom(command.roomId);
    if (!room) return errorAck('room:sync', command.commandId, 'ROOM_NOT_FOUND', '房间不存在');
    if (!this.getMember(command.roomId, sessionId)) return errorAck('room:sync', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    this.emitSnapshotsToSession(command.roomId, sessionId);
    this.emitMessageHistoryToSession(command.roomId, sessionId);
    return { ok: true, roomId: command.roomId, version: room.version };
  }

  disconnect(socket: GameHallSocket, nowMs = Date.now()): void {
    const sessionId = socket.data.sessionId;
    const sockets = this.connections.get(sessionId);
    sockets?.delete(socket.id);
    if (sockets && sockets.size > 0) return;
    this.connections.delete(sessionId);

    const rooms = this.database.raw.prepare(`
      SELECT r.* FROM rooms r JOIN room_members m ON m.room_id=r.id
      WHERE m.session_id=? AND (r.status IN ('active', 'paused') OR r.cleanup_at_ms>? OR r.practice_seat=m.seat OR ${FINISHED_POKER_RESTART_VOTE})
    `).all(sessionId, nowMs) as RoomRow[];
    for (const room of rooms) {
      if (room.status === 'waiting' || room.status === 'finished') {
        if (room.status === 'waiting') {
          this.database.raw.prepare('UPDATE room_members SET disconnected_at_ms=?, ready=0 WHERE room_id=? AND session_id=?')
            .run(nowMs, room.id, sessionId);
          if (room.practice_seat !== null && this.getMember(room.id, sessionId)?.seat === room.practice_seat) {
            this.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(nowMs + WAITING_TTL_MS, room.id);
          }
        } else {
          this.database.raw.prepare('UPDATE room_members SET disconnected_at_ms=?, rematch_ready=0 WHERE room_id=? AND session_id=?')
            .run(nowMs, room.id, sessionId);
        }
        if (this.transferMultiplayerHost(room.id)) this.database.raw.prepare('UPDATE rooms SET version=version+1 WHERE id=?').run(room.id);
        this.emitSnapshots(room.id);
        continue;
      }
      if (room.pause_reason === 'restart') {
        this.database.raw.prepare('UPDATE room_members SET disconnected_at_ms=?, restart_rejoined_at_ms=NULL WHERE room_id=? AND session_id=?')
          .run(nowMs, room.id, sessionId);
        this.emitSnapshots(room.id);
        continue;
      }
      const state = parseGameState(room);
      let remaining: number | null = room.paused_remaining_ms;
      if (room.status === 'active' && state?.kind === 'gomoku') {
        if (this.finishExpiredGomoku(room, state, nowMs)) { this.emitSnapshots(room.id); continue; }
        remaining = state.deadlineAtMs == null ? GOMOKU_TURN_MS : state.deadlineAtMs - nowMs;
      }
      if (room.status === 'active' && state?.kind === 'twenty-four') {
        if (state.phase === 'answering') remaining = Math.max(0, state.deadlineAtMs - nowMs);
        if (state.phase === 'revealing' && room.next_round_at_ms !== null) {
          remaining = Math.max(0, room.next_round_at_ms - nowMs);
        }
      }
      this.database.transaction(() => {
        const fresh = this.getRoom(room.id);
        if (!fresh || (fresh.status !== 'active' && fresh.pause_reason !== 'disconnect')) return;
        const newVersion = fresh.version + 1;
        this.database.raw.prepare(`
          UPDATE room_members
          SET disconnected_at_ms=?, disconnect_deadline_ms=?, disconnect_order=?
          WHERE room_id=? AND session_id=?
        `).run(nowMs, nowMs + DISCONNECT_GRACE_MS, newVersion, room.id, sessionId);
        this.database.raw.prepare(`
          UPDATE rooms SET status='paused', pause_reason='disconnect', paused_remaining_ms=?,
            next_round_at_ms=NULL, version=?, last_activity_ms=? WHERE id=?
        `).run(remaining, newVersion, nowMs, room.id);
      });
      this.emitSnapshots(room.id);
    }
  }

  createRoom(sessionId: string, command: CreateRoomCommand): CommandAck {
    const normalized = normalizeNickname(command.nickname);
    if (!normalized) return errorAck('room:create', command.commandId, 'INVALID_NICKNAME', '昵称需为 1–16 个可显示字符');
    const existing = this.findActiveMembership(sessionId);
    if (existing) return errorAck('room:create', command.commandId, 'ALREADY_IN_ROOM', `你已在房间 ${existing.code} 中`);
    let code = createRoomCode();
    while (this.database.raw.prepare('SELECT 1 FROM rooms WHERE code=?').get(code)) code = createRoomCode();
    const nowMs = Date.now();
    const roomId = randomUUID();
    this.database.transaction(() => {
      this.database.raw.prepare(`
        INSERT INTO rooms(id, code, game_id, status, version, created_at_ms, last_activity_ms, cleanup_at_ms)
        VALUES (?, ?, ?, 'waiting', 0, ?, ?, ?)
      `).run(roomId, code, command.gameId, nowMs, nowMs, nowMs + WAITING_TTL_MS);
      this.database.raw.prepare(`
        INSERT INTO room_members(room_id, seat, session_id, nickname, nickname_key, joined_at_ms)
        VALUES (?, 0, ?, ?, ?, ?)
      `).run(roomId, sessionId, normalized.display, normalized.key, nowMs);
    });
    this.joinSessionSockets(sessionId, roomId);
    this.emitSnapshots(roomId);
    this.emitMessageHistoryToSession(roomId, sessionId);
    return { ok: true, roomId, code, version: 0 };
  }

  joinRoom(sessionId: string, command: JoinRoomCommand): CommandAck {
    const normalized = normalizeNickname(command.nickname);
    if (!normalized) return errorAck('room:join', command.commandId, 'INVALID_NICKNAME', '昵称需为 1–16 个可显示字符');
    const room = this.database.raw.prepare('SELECT * FROM rooms WHERE code=?').get(command.code) as RoomRow | undefined;
    if (!room) return errorAck('room:join', command.commandId, 'ROOM_NOT_FOUND', '没有找到这个房间');
    const sameMembership = this.database.raw.prepare('SELECT 1 FROM room_members WHERE room_id=? AND session_id=?').get(room.id, sessionId);
    if (sameMembership) {
      this.joinSessionSockets(sessionId, room.id);
      this.emitSnapshots(room.id);
      this.emitMessageHistoryToSession(room.id, sessionId);
      return { ok: true, roomId: room.id, code: room.code, version: room.version };
    }
    const existing = this.findActiveMembership(sessionId);
    if (existing) return errorAck('room:join', command.commandId, 'ALREADY_IN_ROOM', `你已在房间 ${existing.code} 中`);
    if (room.status !== 'waiting') return errorAck('room:join', command.commandId, 'ROOM_NOT_JOINABLE', '这个房间已经开局或结束');
    const nowMs = Date.now();
    const ack = this.database.transaction((): CommandAck => {
      const current = this.getRoom(room.id);
      if (!current || current.status !== 'waiting') return errorAck('room:join', command.commandId, 'ROOM_NOT_JOINABLE', '这个房间已经开局或结束');
      const members = this.getMembers(room.id);
      const bots = current.game_id === 'texas-holdem' ? this.getPokerBots(room.id) : this.getBoardBots(current);
      const capacity = roomCapacity(current.game_id);
      const occupiedSeats = new Set([...members, ...bots].map(({ seat }) => Number(seat)));
      const freeSeat = Array.from({ length: capacity }, (_, index) => index).find((index) => !occupiedSeats.has(index));
      const replacedBot = freeSeat === undefined && current.practice_seat !== null ? bots[0] : undefined;
      const seat = freeSeat ?? replacedBot?.seat;
      if (seat === undefined) return errorAck('room:join', command.commandId, 'ROOM_FULL', '房间已经坐满');
      if (members.some((member) => member.nickname_key === normalized.key)) {
        return errorAck('room:join', command.commandId, 'NICKNAME_TAKEN', '房间里已有同名玩家');
      }
      if (replacedBot) {
        const deleteBot = current.game_id === 'texas-holdem'
          ? 'DELETE FROM poker_bot_seats WHERE room_id=? AND seat=?'
          : 'DELETE FROM board_bot_seats WHERE room_id=? AND seat=?';
        this.database.raw.prepare(deleteBot).run(room.id, replacedBot.seat);
      }
      this.database.raw.prepare(`
        INSERT INTO room_members(room_id, seat, session_id, nickname, nickname_key, joined_at_ms)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(room.id, seat, sessionId, normalized.display, normalized.key, nowMs);
      this.database.raw.prepare('UPDATE rooms SET version=version+1, last_activity_ms=?, cleanup_at_ms=? WHERE id=?')
        .run(nowMs, nowMs + WAITING_TTL_MS, room.id);
      return { ok: true, roomId: room.id, code: room.code, version: current.version + 1 };
    });
    if (!ack.ok) return ack;
    this.joinSessionSockets(sessionId, room.id);
    this.emitSnapshots(room.id);
    this.emitMessageHistoryToSession(room.id, sessionId);
    return ack;
  }

  setReady(sessionId: string, command: ReadyRoomCommand): CommandAck {
    const room = this.getRoom(command.roomId);
    if (!room) return errorAck('room:ready', command.commandId, 'ROOM_NOT_FOUND', '房间不存在');
    const member = this.getMember(room.id, sessionId);
    if (!member) return errorAck('room:ready', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    if (room.status !== 'waiting') return errorAck('room:ready', command.commandId, 'ROOM_ALREADY_STARTED', '对局已经开始');
    if (room.practice_seat !== null) return practiceLocked('room:ready', command.commandId);
    if (this.getBoardBots(room).length) return errorAck('room:ready', command.commandId, 'BOARD_SETUP_REQUIRED', '请先选择人机对局设置');
    const nowMs = Date.now();
    const resultingVersion = room.version + 1;
    this.database.transaction(() => {
      this.database.raw.prepare('UPDATE room_members SET ready=? WHERE room_id=? AND session_id=?')
        .run(command.ready ? 1 : 0, room.id, sessionId);
      const members = this.getMembers(room.id);
      if (room.game_id !== 'splendor' && room.game_id !== 'texas-holdem' && members.length === 2 && members.every((item) => item.ready === 1 && this.isOnline(item.session_id))) {
        const state = createInitialGame(room.game_id, nowMs);
        this.database.raw.prepare(`
          UPDATE rooms SET status='active', version=?, round_no=round_no+1, state_json=?, state_schema_version=?, pause_reason=NULL,
            finish_reason=NULL, next_round_at_ms=?, last_activity_ms=?, cleanup_at_ms=? WHERE id=?
        `).run(resultingVersion, serializeGameState(state), gameStateSchemaVersion(room.game_id), state.kind === 'gomoku' ? state.deadlineAtMs! : null, nowMs, nowMs + WAITING_TTL_MS, room.id);
      } else {
        this.database.raw.prepare('UPDATE rooms SET version=?, last_activity_ms=?, cleanup_at_ms=? WHERE id=?')
          .run(resultingVersion, nowMs, nowMs + WAITING_TTL_MS, room.id);
      }
    });
    this.emitSnapshots(room.id);
    return { ok: true, roomId: room.id, version: resultingVersion };
  }

  startRoom(sessionId: string, command: StartRoomCommand): CommandAck {
    const ack = this.executeRoomCommand('room:start', sessionId, command, (): CommandAck => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return errorAck('room:start', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
      if (room.practice_seat !== null) return practiceLocked('room:start', command.commandId);
      const multiplayer = room.game_id === 'splendor' || room.game_id === 'texas-holdem';
      if (room.host_seat !== member.seat || (!multiplayer && !supportsBoardBots(room.game_id))) {
        return errorAck('room:start', command.commandId, 'HOST_ONLY', '仅房主可以开始此对局');
      }
      if (room.version !== command.expectedVersion) return errorAck('room:start', command.commandId, 'VERSION_CONFLICT', '房间已更新，请重试', true, room.version);
      if (room.status !== 'waiting') return errorAck('room:start', command.commandId, 'ROOM_ALREADY_STARTED', '当前不能开始对局');
      const members = this.getMembers(room.id);
      const setup = command.boardSetup;
      const pokerBots = room.game_id === 'texas-holdem' ? this.getPokerBots(room.id) : [];
      const seats = [...members, ...pokerBots].map(({ seat }) => seat);
      let firstPlayer: Player | undefined;
      if (multiplayer) {
        if (setup) return errorAck('room:start', command.commandId, 'INVALID_BOARD_SETUP', '当前游戏没有此开局设置');
        if (seats.length < 2 || seats.length > roomCapacity(room.game_id) || !members.every((item) => this.isOnline(item.session_id) && (item.seat === room.host_seat || item.ready))) return errorAck('room:start', command.commandId, 'PLAYERS_NOT_READY', '至少两个座位，真人成员需在线并准备');
      } else {
        if (!setup) return errorAck('room:start', command.commandId, 'BOARD_SETUP_REQUIRED', '请先选择人机对局设置');
        const bots = this.getBoardBots(room);
        const bot = bots[0];
        if (members.length !== 1 || bots.length !== 1 || !bot || bot.seat === member.seat || !this.isOnline(member.session_id)) {
          return errorAck('room:start', command.commandId, 'PLAYERS_NOT_READY', '人机对局需要一位在线玩家和一位电脑');
        }
        if (setup.level === 'hell' && room.game_id !== 'gomoku') return errorAck('room:start', command.commandId, 'INVALID_BOT_LEVEL', '只有五子棋支持地狱难度');
        firstPlayer = setup.starter === 'human' ? requireBinaryPlayer(member.seat) : bot.seat;
        this.database.raw.prepare('UPDATE board_bot_seats SET level=? WHERE room_id=? AND seat=?')
          .run(setup.level, room.id, bot.seat);
      }
      this.database.raw.prepare('UPDATE room_members SET ready=1 WHERE room_id=? AND seat=?').run(room.id, room.host_seat);
      const nowMs = Date.now();
      const state = createInitialGame(room.game_id, nowMs, firstPlayer, seats);
      this.database.raw.prepare(`UPDATE rooms SET status='active', version=version+1, round_no=round_no+1,
        state_json=?, state_schema_version=?, pause_reason=NULL, finish_reason=NULL, next_round_at_ms=?, poker_restart_json=NULL,
        last_activity_ms=?, cleanup_at_ms=? WHERE id=?`).run(serializeGameState(state), gameStateSchemaVersion(room.game_id),
          state.kind === 'gomoku' ? state.deadlineAtMs! : null, nowMs, nowMs + WAITING_TTL_MS, room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    });
    this.emitSnapshots(command.roomId);
    return ack;
  }

  reopenRoom(sessionId: string, command: ReopenRoomCommand): CommandAck {
    const ack = this.executeRoomCommand('room:reopen', sessionId, command, (): CommandAck => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return errorAck('room:reopen', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
      if ((room.game_id !== 'splendor' && room.game_id !== 'texas-holdem') || room.host_seat !== member.seat) return errorAck('room:reopen', command.commandId, 'HOST_ONLY', '仅多人牌桌房主可以返回等待区');
      if (room.version !== command.expectedVersion) return errorAck('room:reopen', command.commandId, 'VERSION_CONFLICT', '房间已更新，请重试', true, room.version);
      if (room.practice_seat !== null) return practiceLocked('room:reopen', command.commandId);
      if (room.status !== 'finished') return errorAck('room:reopen', command.commandId, 'GAME_NOT_FINISHED', '本局结束后才可返回等待区');
      const members = this.getMembers(room.id);
      if (canRestartPoker(parseGameState(room), members)) {
        return errorAck('room:reopen', command.commandId, 'POKER_RESTART_VOTE_REQUIRED', '所有真人出局后，需要通过重开表决返回等待区');
      }
      for (const item of members) {
        if (!this.isOnline(item.session_id)) this.database.raw.prepare('DELETE FROM room_members WHERE room_id=? AND session_id=?').run(room.id, item.session_id);
      }
      return this.resetWaitingRoom(room);
    });
    this.emitSnapshots(command.roomId);
    return ack;
  }

  returnToWaiting(sessionId: string, command: ReturnToWaitingCommand): CommandAck {
    const event = 'room:return-to-waiting';
    const ack = this.executeRoomCommand(event, sessionId, command, () => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return errorAck(event, command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
      if (room.version !== command.expectedVersion) return errorAck(event, command.commandId, 'VERSION_CONFLICT', '房间已更新，请重试', true, room.version);
      if (room.status === 'waiting') return { ok: true, roomId: room.id, code: room.code, version: room.version };

      const members = this.getMembers(room.id);
      const state = parseGameState(room);
      if (canRestartPoker(state, members)) {
        return errorAck(event, command.commandId, 'POKER_RESTART_VOTE_REQUIRED', '所有真人出局后，需要通过重开表决返回等待房');
      }
      if (room.status === 'finished' && members.some((item) => this.findActiveMembership(item.session_id, room.id))) {
        return errorAck(event, command.commandId, 'MEMBER_IN_ANOTHER_ROOM', '已有成员进入其他房间，无法一起返回等待房');
      }
      if (room.status !== 'finished') this.persistForfeit(room, state, member.seat, 'left_room', Date.now());
      return this.resetWaitingRoom(room);
    });
    if (ack.ok) this.emitSnapshots(command.roomId);
    else this.emitSnapshotsToSession(command.roomId, sessionId);
    return ack;
  }

  setRoomPractice(sessionId: string, command: RoomPracticeCommand): CommandAck {
    const event = 'room:practice';
    const ack = this.executeRoomCommand(event, sessionId, command, () => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return errorAck(event, command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
      if (room.version !== command.expectedVersion) return errorAck(event, command.commandId, 'VERSION_CONFLICT', '房间已更新，请重试', true, room.version);
      if (room.status !== 'waiting') return errorAck(event, command.commandId, 'ROOM_ALREADY_STARTED', '当前不能切换练习状态');
      const entering = command.action === 'enter';
      const practiceSeat = entering ? member.seat : null;
      if (room.practice_seat === practiceSeat) return { ok: true, roomId: room.id, version: room.version };
      if (room.practice_seat !== null && room.practice_seat !== member.seat) return practiceLocked(event, command.commandId);
      if (entering) {
        if (room.host_seat !== member.seat) return errorAck(event, command.commandId, 'HOST_ONLY', '仅房主可以进入本地练习');
        if (this.getMembers(room.id).length !== 1) return errorAck(event, command.commandId, 'PRACTICE_REQUIRES_SOLO', '有好友入座时可在房间内开始对局');
        const supported = room.game_id === 'twenty-four' || (room.game_id === 'texas-holdem'
          ? this.getPokerBots(room.id).length > 0 : supportsBoardBots(room.game_id) && this.getBoardBots(room).length === 1);
        if (!supported) return errorAck(event, command.commandId, 'PRACTICE_UNAVAILABLE', '当前房间无法进入本地练习');
      }
      const nowMs = Date.now();
      this.database.raw.prepare('UPDATE room_members SET ready=0 WHERE room_id=?').run(room.id);
      this.database.raw.prepare('UPDATE rooms SET practice_seat=?, version=version+1, last_activity_ms=?, cleanup_at_ms=? WHERE id=?')
        .run(practiceSeat, nowMs, nowMs + WAITING_TTL_MS, room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    });
    if (ack.ok) this.emitSnapshots(command.roomId);
    else this.emitSnapshotsToSession(command.roomId, sessionId);
    return ack;
  }

  restartPoker(sessionId: string, command: PokerRestartCommand): CommandAck {
    const event = 'poker:restart';
    const fail = (code: string, message: string) => errorAck(event, command.commandId, code, message);
    const ack = this.executeRoomCommand(event, sessionId, command, () => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return fail('NOT_A_MEMBER', '你不在这个房间');
      if (room.game_id !== 'texas-holdem') return fail('POKER_RESTART_UNAVAILABLE', '仅德州好友房支持此表决');
      const isHost = member.seat === room.host_seat;
      if ((command.action === 'propose' || command.action === 'cancel') && !isHost) {
        return fail('HOST_ONLY', '仅房主可以发起或取消重开');
      }
      const vote = storedPokerRestart(room);
      const proposal = vote?.proposal;
      if (command.action === 'propose' ? command.round !== room.round_no : command.proposalId !== proposal?.id) {
        return fail('POKER_RESTART_STALE', '本次重开表决已失效');
      }
      if (room.status === 'paused') return fail('ROOM_PAUSED', '对局恢复后可继续表决');
      const members = this.getMembers(room.id);
      const nowMs = Date.now();
      if ((room.status !== 'active' && room.status !== 'finished')
        || (room.status === 'finished' && room.cleanup_at_ms <= nowMs && !proposal)
        || !canRestartPoker(parseGameState(room), members)) {
        return fail('POKER_RESTART_UNAVAILABLE', '全部真人出局后才可提议重开');
      }
      const round = room.round_no;
      let nextVote: PokerRestartView;
      if (command.action === 'propose') {
        if (proposal) return fail('POKER_RESTART_ALREADY_PROPOSED', '已经发起重开表决');
        if (room.status === 'finished' && members.some((item) => this.findActiveMembership(item.session_id))) {
          return fail('POKER_RESTART_UNAVAILABLE', '已有成员进入其他房间');
        }
        if (members.length === 1) return this.resetWaitingRoom(room);
        nextVote = { round, proposal: { id: randomUUID(), approvals: [member.seat] } };
      } else if (command.action === 'cancel' || command.action === 'reject') {
        nextVote = { round, proposal: null, notice: command.action === 'cancel' ? 'cancelled' : 'declined' };
      } else {
        // The proposal and its round identify the vote even if a bot has acted
        // since the client observed the room version.
        if (!proposal) return fail('POKER_RESTART_STALE', '本次重开表决已失效');
        if (proposal.approvals.includes(member.seat)) return { ok: true, roomId: room.id, version: room.version };
        const approvals = [...proposal.approvals, member.seat];
        if (members.every((item) => approvals.includes(item.seat))) return this.resetWaitingRoom(room);
        nextVote = { round, proposal: { id: proposal.id, approvals } };
      }
      const cleanupAt = room.status === 'finished' && !nextVote.proposal ? nowMs + FINISHED_TTL_MS : room.cleanup_at_ms;
      this.database.raw.prepare('UPDATE rooms SET poker_restart_json=?, version=version+1, last_activity_ms=?, cleanup_at_ms=? WHERE id=?')
        .run(JSON.stringify(nextVote), nowMs, cleanupAt, room.id);
      if (!nextVote.proposal) this.transferMultiplayerHost(room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    });
    if (ack.ok) this.emitSnapshots(command.roomId);
    else this.emitSnapshotsToSession(command.roomId, sessionId);
    return ack;
  }

  private resetWaitingRoom(room: RoomRow): CommandAck {
    this.database.raw.prepare(`UPDATE room_members SET ready=0, rematch_ready=0,
      disconnect_deadline_ms=NULL, disconnect_order=NULL, restart_rejoined_at_ms=NULL WHERE room_id=?`).run(room.id);
    const nowMs = Date.now();
    this.database.raw.prepare(`UPDATE rooms SET status='waiting', version=?, state_json=NULL,
      pause_reason=NULL, paused_remaining_ms=NULL, restart_deadline_ms=NULL, next_round_at_ms=NULL,
      finish_reason=NULL, poker_restart_json=NULL, practice_seat=NULL, last_activity_ms=?, cleanup_at_ms=? WHERE id=?`)
      .run(room.version + 1, nowMs, nowMs + WAITING_TTL_MS, room.id);
    return { ok: true, roomId: room.id, code: room.code, version: room.version + 1 };
  }

  setPokerBot(sessionId: string, command: SetPokerBotCommand): CommandAck {
    const event = 'poker:bot:set';
    return this.editHostRoom(event, sessionId, command, (gameId) => gameId === 'texas-holdem', (room) => {
      if (room.status !== 'waiting') return errorAck(event, command.commandId, 'ROOM_ALREADY_STARTED', '开局后不能调整电脑座位');
      if (this.getMembers(room.id).some(({ seat }) => seat === command.seat)) return errorAck(event, command.commandId, 'SEAT_OCCUPIED', '这是真人座位');
      const current = this.getPokerBots(room.id).find(({ seat }) => seat === command.seat);
      if ((current?.level ?? null) === command.level) return null;
      if (command.level === null) this.database.raw.prepare('DELETE FROM poker_bot_seats WHERE room_id=? AND seat=?').run(room.id, command.seat);
      else this.database.raw.prepare(`INSERT INTO poker_bot_seats(room_id, seat, level) VALUES (?, ?, ?)
        ON CONFLICT(room_id, seat) DO UPDATE SET level=excluded.level`).run(room.id, command.seat, command.level);
      return true;
    });
  }

  setBoardBot(sessionId: string, command: SetBoardBotCommand): CommandAck {
    const event = 'room:bot:set';
    return this.editHostRoom(event, sessionId, command, supportsBoardBots, (room) => {
      if (room.status !== 'waiting') return errorAck(event, command.commandId, 'ROOM_ALREADY_STARTED', '开局后不能调整电脑座位');
      if (command.level === 'hell' && room.game_id !== 'gomoku') return errorAck(event, command.commandId, 'INVALID_BOT_LEVEL', '只有五子棋支持地狱难度');
      if (this.getMembers(room.id).some(({ seat }) => seat === command.seat)) return errorAck(event, command.commandId, 'SEAT_OCCUPIED', '这是真人座位');
      const current = this.getBoardBots(room).find(({ seat }) => seat === command.seat);
      if ((current?.level ?? null) === command.level) return null;
      if (command.level === null) this.database.raw.prepare('DELETE FROM board_bot_seats WHERE room_id=? AND seat=?').run(room.id, command.seat);
      else this.database.raw.prepare(`INSERT INTO board_bot_seats(room_id, seat, level) VALUES (?, ?, ?)
        ON CONFLICT(room_id, seat) DO UPDATE SET level=excluded.level`).run(room.id, command.seat, command.level);
      this.database.raw.prepare('UPDATE room_members SET ready=0 WHERE room_id=?').run(room.id);
      return true;
    });
  }

  setPokerAdvice(sessionId: string, command: SetPokerAdviceCommand): CommandAck {
    const event = 'poker:advice:set';
    return this.editHostRoom(event, sessionId, command, (gameId) => gameId === 'texas-holdem', (room) => {
      if (room.status !== 'waiting') return errorAck(event, command.commandId, 'ROOM_ALREADY_STARTED', '开局后不能调整行动建议');
      if (Boolean(room.poker_advice_enabled) === command.enabled) return null;
      this.database.raw.prepare('UPDATE rooms SET poker_advice_enabled=? WHERE id=?').run(Number(command.enabled), room.id);
      return true;
    });
  }

  private editHostRoom(event: string, sessionId: string, command: StartRoomCommand, supported: (gameId: GameId) => boolean, change: (room: RoomRow) => true | null | CommandAck): CommandAck {
    const ack = this.executeRoomCommand(event, sessionId, command, () => {
      const room = this.getRoom(command.roomId);
      const member = room && this.getMember(room.id, sessionId);
      if (!room || !member) return errorAck(event, command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
      if (!supported(room.game_id) || room.host_seat !== member.seat) return errorAck(event, command.commandId, 'HOST_ONLY', '仅支持此设置的房间房主可以操作');
      if (room.version !== command.expectedVersion) return errorAck(event, command.commandId, 'VERSION_CONFLICT', '房间已更新，请重试', true, room.version);
      if (room.practice_seat !== null) return practiceLocked(event, command.commandId);
      const result = change(room);
      if (result === null) return { ok: true, roomId: room.id, version: room.version };
      if (result !== true) return result;
      const nowMs = Date.now();
      this.database.raw.prepare('UPDATE rooms SET version=version+1, last_activity_ms=?, cleanup_at_ms=? WHERE id=?')
        .run(nowMs, room.status === 'waiting' ? nowMs + WAITING_TTL_MS : room.cleanup_at_ms, room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    });
    if (ack.ok) this.emitSnapshots(command.roomId);
    else this.emitSnapshotsToSession(command.roomId, sessionId);
    return ack;
  }

  async pokerAdvice(sessionId: string, command: PokerAdviceCommand): Promise<CommandAck> {
    const event = 'poker:advice';
    const hash = requestHash({ event, ...command });
    const reused = () => errorAck(event, command.commandId, 'COMMAND_ID_REUSED', '同一个 commandId 不能用于不同操作');
    if (!this.getMember(command.roomId, sessionId)) return errorAck(event, command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    const receipt = this.database.raw.prepare('SELECT request_hash, outcome_json FROM processed_actions WHERE session_id=? AND action_id=?')
      .get(sessionId, command.commandId) as { request_hash: string; outcome_json: string } | undefined;
    if (receipt) return receipt.request_hash === hash ? JSON.parse(receipt.outcome_json) as CommandAck : reused();
    const key = `${sessionId}:${command.commandId}`;
    const pending = this.pendingAdvice.get(key);
    if (pending) return pending.hash === hash ? pending.promise : reused();
    const observation = this.pokerAdviceObservation(sessionId, command);
    if ('ok' in observation) return observation;
    const promise = this.pokerEvaluator.evaluate(observation, 'hard').then((decision) => {
      if (this.closed || !decision) return errorAck(event, command.commandId, 'ADVICE_UNAVAILABLE', '建议暂时不可用，请重试', true);
      return this.executeRoomCommand(event, sessionId, command, () => {
        const fresh = this.pokerAdviceObservation(sessionId, command);
        return 'ok' in fresh ? fresh : { ok: true, roomId: command.roomId, version: command.expectedVersion, pokerAdvice: decision };
      });
    });
    this.pendingAdvice.set(key, { hash, promise });
    try { return await promise; }
    finally { this.pendingAdvice.delete(key); }
  }

  private pokerAdviceObservation(sessionId: string, command: PokerAdviceCommand): PokerObservation | CommandAck {
    const event = 'poker:advice';
    const room = this.getRoom(command.roomId);
    const member = room && this.getMember(room.id, sessionId);
    if (!room || !member) return errorAck(event, command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    if (room.game_id !== 'texas-holdem' || !room.poker_advice_enabled) return errorAck(event, command.commandId, 'ADVICE_DISABLED', '房主未开启行动建议');
    if (room.version !== command.expectedVersion) return errorAck(event, command.commandId, 'VERSION_CONFLICT', '牌局已更新，请重试', true, room.version);
    if (room.status !== 'active') return errorAck(event, command.commandId, 'GAME_NOT_ACTIVE', '当前无法获取行动建议', true);
    const state = parseGameState(room);
    const observation = state?.kind === 'texas-holdem' ? observePokerTurn(texasHoldemDefinition.viewFor(state, member.seat, Date.now())) : null;
    return observation ?? errorAck(event, command.commandId, 'NOT_YOUR_TURN', '轮到你时可以获取行动建议');
  }

  private executeRoomCommand(event: string, sessionId: string, command: ReturnToWaitingCommand, operation: () => CommandAck): CommandAck {
    return this.database.transaction(() => {
      const hash = requestHash({ event, ...command });
      const receipt = this.database.raw.prepare('SELECT request_hash, outcome_json FROM processed_actions WHERE session_id=? AND action_id=?')
        .get(sessionId, command.commandId) as { request_hash: string; outcome_json: string } | undefined;
      if (receipt) return receipt.request_hash === hash ? JSON.parse(receipt.outcome_json) as CommandAck
        : errorAck(event, command.commandId, 'COMMAND_ID_REUSED', '同一个 commandId 不能用于不同操作');
      const outcome = operation();
      const room = this.getRoom(command.roomId);
      if (room && this.getMember(room.id, sessionId)) this.database.raw.prepare(`
        INSERT INTO processed_actions(session_id, action_id, room_id, request_hash, expected_version,
          outcome_json, resulting_version, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, command.commandId, room.id, hash, command.expectedVersion, JSON.stringify(outcome), room.version, Date.now());
      return outcome;
    });
  }

  leaveRoom(sessionId: string, command: LeaveRoomCommand): CommandAck {
    const room = this.getRoom(command.roomId);
    if (!room) return errorAck('room:leave', command.commandId, 'ROOM_NOT_FOUND', '房间不存在');
    const member = this.getMember(room.id, sessionId);
    if (!member) return errorAck('room:leave', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    if (command.waitingVersion !== undefined && (
      room.status !== 'waiting' || room.version !== command.waitingVersion || this.getMembers(room.id).length !== 1
    )) {
      this.emitSnapshotsToSession(room.id, sessionId);
      return errorAck('room:leave', command.commandId, 'WAITING_ROOM_CHANGED', '等待房已更新，请确认座位后重试', true, room.version);
    }
    const nowMs = Date.now();
    if (room.game_id === 'splendor' || room.game_id === 'texas-holdem') {
      this.database.transaction(() => {
        const state = parseGameState(room);
        const aborted = state?.kind === 'splendor' && room.status !== 'finished' ? abortSplendorState(state, 'leave')
          : state?.kind === 'texas-holdem' && room.status !== 'finished' ? finishStateByForfeit(state, member.seat, 'leave') : state;
        this.database.raw.prepare('DELETE FROM room_members WHERE room_id=? AND session_id=?').run(room.id, sessionId);
        this.database.raw.prepare(`UPDATE rooms SET status=?, state_json=?, version=version+1, last_activity_ms=?, cleanup_at_ms=?,
          pause_reason=NULL, paused_remaining_ms=NULL, restart_deadline_ms=NULL, next_round_at_ms=NULL, poker_restart_json=NULL,
          practice_seat=CASE WHEN practice_seat=? THEN NULL ELSE practice_seat END WHERE id=?`)
          .run(room.status === 'waiting' ? 'waiting' : 'finished', aborted ? serializeGameState(aborted) : null,
            nowMs, nowMs + (room.status === 'waiting' ? WAITING_TTL_MS : FINISHED_TTL_MS), member.seat, room.id);
        this.database.raw.prepare('UPDATE room_members SET disconnect_deadline_ms=NULL, disconnect_order=NULL WHERE room_id=?').run(room.id);
        this.transferMultiplayerHost(room.id);
      });
      this.leaveSessionSockets(sessionId, room.id);
      if (this.getMembers(room.id).length === 0) this.closeRoom(room.id, 'room_closed');
      else this.emitSnapshots(room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    }
    if (this.getBoardBots(room).length) {
      this.leaveSessionSockets(sessionId, room.id);
      this.closeRoom(room.id, 'room_closed');
      return { ok: true, roomId: room.id, version: room.version + 1 };
    }
    if (room.status === 'active' || room.status === 'paused') {
      this.finishWithLoser(room, member.seat, 'left_room', nowMs);
      this.database.raw.prepare('DELETE FROM room_members WHERE room_id=? AND session_id=?').run(room.id, sessionId);
      this.leaveSessionSockets(sessionId, room.id);
      this.emitSnapshots(room.id);
      return { ok: true, roomId: room.id, version: room.version + 1 };
    }
    if (room.status === 'waiting' && member.seat === 1) {
      const version = room.version + 1;
      this.database.transaction(() => {
        this.database.raw.prepare('DELETE FROM room_members WHERE room_id=? AND session_id=?').run(room.id, sessionId);
        this.database.raw.prepare(`UPDATE rooms SET version=?, last_activity_ms=?, cleanup_at_ms=?,
          practice_seat=CASE WHEN practice_seat=? THEN NULL ELSE practice_seat END WHERE id=?`)
          .run(version, nowMs, nowMs + WAITING_TTL_MS, member.seat, room.id);
      });
      this.leaveSessionSockets(sessionId, room.id);
      this.emitSnapshots(room.id);
      return { ok: true, roomId: room.id, version };
    }
    // The remaining waiting host or a finished room closes here. The leaving
    // session may have several tabs; none should receive a room:closed notice
    // for its own acknowledged leave, while other members still need it.
    this.leaveSessionSockets(sessionId, room.id);
    this.closeRoom(room.id, 'room_closed');
    return { ok: true, roomId: room.id, version: room.version + 1 };
  }

  requestRematch(sessionId: string, command: RematchCommand): CommandAck {
    const room = this.getRoom(command.roomId);
    if (!room) return errorAck('game:rematch', command.commandId, 'ROOM_NOT_FOUND', '房间不存在');
    const member = this.getMember(room.id, sessionId);
    if (!member) return errorAck('game:rematch', command.commandId, 'NOT_A_MEMBER', '你不在这个房间');
    if (room.game_id === 'splendor' || room.game_id === 'texas-holdem' || room.status !== 'finished' || this.getMembers(room.id).length + this.getBoardBots(room).length !== 2) {
      return errorAck('game:rematch', command.commandId, 'REMATCH_UNAVAILABLE', '当前不能发起复赛');
    }
    const nowMs = Date.now();
    const newVersion = room.version + 1;
    this.database.transaction(() => {
      this.database.raw.prepare('UPDATE room_members SET rematch_ready=? WHERE room_id=? AND session_id=?')
        .run(command.requested ? 1 : 0, room.id, sessionId);
      const members = this.getMembers(room.id);
      if (members.every((item) => item.rematch_ready === 1 && this.isOnline(item.session_id))) {
        const previous = parseGameState(room);
        let role: Player | undefined;
        if (previous?.kind === 'gomoku') role = otherPlayer(previous.blackPlayer);
        if (previous?.kind === 'connect-four') role = otherPlayer(previous.firstPlayer);
        if (previous?.kind === 'reversi') role = otherPlayer(previous.blackPlayer);
        if (previous?.kind === 'dots-and-boxes') role = otherPlayer(previous.firstPlayer);
        if (previous?.kind === 'quoridor') {
          const previousSouth = previous.goalRows[0] === 0 ? 0 : 1;
          role = otherPlayer(previousSouth);
        }
        const state = createInitialGame(room.game_id, nowMs, role);
        this.database.raw.prepare(`
          UPDATE rooms SET status='active', version=?, round_no=round_no+1, state_json=?, state_schema_version=?, pause_reason=NULL,
            paused_remaining_ms=NULL, restart_deadline_ms=NULL, next_round_at_ms=?, finish_reason=NULL,
            last_activity_ms=?, cleanup_at_ms=? WHERE id=?
        `).run(newVersion, serializeGameState(state), gameStateSchemaVersion(room.game_id), state.kind === 'gomoku' ? state.deadlineAtMs! : null, nowMs, nowMs + WAITING_TTL_MS, room.id);
        this.database.raw.prepare(`
          UPDATE room_members SET ready=1, rematch_ready=0, disconnected_at_ms=NULL,
            disconnect_deadline_ms=NULL, disconnect_order=NULL WHERE room_id=?
        `).run(room.id);
      } else {
        this.database.raw.prepare('UPDATE rooms SET version=?, last_activity_ms=? WHERE id=?').run(newVersion, nowMs, room.id);
      }
    });
    this.emitSnapshots(room.id);
    return { ok: true, roomId: room.id, version: newVersion };
  }

  applyGameAction(sessionId: string, command: GameActionCommand): CommandAck {
    const initialRoom = this.getRoom(command.roomId);
    if (!initialRoom) return errorAck('game:action', command.actionId, 'ROOM_NOT_FOUND', '房间不存在');
    const member = this.getMember(initialRoom.id, sessionId);
    if (!member) return errorAck('game:action', command.actionId, 'NOT_A_MEMBER', '你不在这个房间');
    const hash = requestHash(command);
    let shouldBroadcast = false;
    const ack = this.database.transaction((): CommandAck => {
      const receipt = this.database.raw.prepare('SELECT request_hash, outcome_json FROM processed_actions WHERE session_id=? AND action_id=?')
        .get(sessionId, command.actionId) as { request_hash: string; outcome_json: string } | undefined;
      if (receipt) {
        if (receipt.request_hash !== hash) return errorAck('game:action', command.actionId, 'ACTION_ID_REUSED', '同一个 actionId 不能用于不同操作');
        return JSON.parse(receipt.outcome_json) as CommandAck;
      }
      const room = this.getRoom(command.roomId);
      if (!room) return errorAck('game:action', command.actionId, 'ROOM_NOT_FOUND', '房间不存在');
      let outcome: CommandAck;
      let resultingVersion = room.version;
      if (room.status !== 'active' && !(room.game_id === 'splendor' && room.status === 'paused' && command.action.type === 'resign')) {
        outcome = errorAck('game:action', command.actionId, room.status === 'paused' ? 'ROOM_PAUSED' : 'GAME_NOT_ACTIVE', room.status === 'paused' ? '对局暂停中' : '对局尚未开始或已经结束', true, room.version);
      } else if (command.expectedVersion !== room.version) {
        outcome = errorAck('game:action', command.actionId, 'VERSION_CONFLICT', '状态已更新，请基于最新棋盘重试', true, room.version);
      } else {
        const state = parseGameState(room);
        if (!state) {
          outcome = errorAck('game:action', command.actionId, 'STATE_MISSING', '对局状态不可用');
        } else {
          const nowMs = Date.now();
          const advanced = validateAndAdvance(state, member.seat, command.action, nowMs);
          if (!advanced.ok) {
            outcome = errorAck('game:action', command.actionId, 'INVALID_ACTION', advanced.message);
          } else {
            const result = advanced.result;
            if (!result.ok && !result.state) {
              outcome = errorAck('game:action', command.actionId, result.error.code, result.error.message, false, room.version);
            } else {
              const nextState = result.state!;
              resultingVersion = this.persistGameAdvance(room, nextState, nowMs);
              shouldBroadcast = true;
              outcome = result.ok
                ? { ok: true, roomId: room.id, version: resultingVersion }
                : errorAck('game:action', command.actionId, result.error.code, result.error.message, false, resultingVersion);
            }
          }
        }
      }
      this.transferMultiplayerHost(room.id);
      this.database.raw.prepare(`
        INSERT INTO processed_actions(session_id, action_id, room_id, request_hash, expected_version,
          outcome_json, resulting_version, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, command.actionId, room.id, hash, command.expectedVersion, JSON.stringify(outcome), resultingVersion, Date.now());
      return outcome;
    });
    if (shouldBroadcast) this.emitSnapshots(command.roomId);
    else this.emitSnapshotsToSession(command.roomId, sessionId);
    return ack;
  }

  private persistGameAdvance(room: RoomRow, nextState: GameState, nowMs: number): number {
    const finished = gameResult(nextState) !== null;
    if (finished !== (nextState.phase === 'finished')) throw new Error('game result and phase disagree');
    const nextRoundAt = nextState.kind === 'gomoku' ? nextState.deadlineAtMs ?? null
      : nextState.kind === 'twenty-four' && nextState.phase === 'revealing' ? nowMs + REVEAL_MS : null;
    const updated = this.database.raw.prepare(`
      UPDATE rooms SET state_json=?, state_schema_version=?, status=?, version=version+1, next_round_at_ms=?, finish_reason=?,
        last_activity_ms=?, cleanup_at_ms=? WHERE id=? AND version=?
    `).run(serializeGameState(nextState), gameStateSchemaVersion(room.game_id), finished ? 'finished' : 'active', nextRoundAt,
      finished ? 'game_result' : null, nowMs, finished ? nowMs + FINISHED_TTL_MS : room.cleanup_at_ms, room.id, room.version);
    if (updated.changes !== 1) throw new Error('room version changed during transaction');
    if (finished && (nextState.kind === 'splendor' || nextState.kind === 'texas-holdem')) {
      this.database.raw.prepare('UPDATE rooms SET pause_reason=NULL, paused_remaining_ms=NULL, restart_deadline_ms=NULL WHERE id=?').run(room.id);
      this.database.raw.prepare('UPDATE room_members SET disconnect_deadline_ms=NULL, disconnect_order=NULL WHERE room_id=?').run(room.id);
    }
    return room.version + 1;
  }

  private getPokerBots(roomId: string): BotSeat[] {
    return this.database.raw.prepare('SELECT seat, level FROM poker_bot_seats WHERE room_id=? ORDER BY seat').all(roomId) as BotSeat[];
  }

  private getBoardBots(room: RoomRow): BoardBotSeat[] {
    if (!supportsBoardBots(room.game_id)) return [];
    return this.database.raw.prepare('SELECT seat, level FROM board_bot_seats WHERE room_id=? ORDER BY seat').all(room.id) as BoardBotSeat[];
  }

  private cancelBoardBot(roomId: string): void {
    const job = this.boardBots.get(roomId);
    if (!job) return;
    this.boardBots.delete(roomId);
    clearTimeout(job.timer);
    job.controller.abort();
  }

  private syncBoardBot(room: RoomRow, state: SoloState, bots: BoardBotSeat[], delay = 250): void {
    const bot = room.status === 'active' && !this.closed ? nextBoardBot(state, bots) : undefined;
    const existing = this.boardBots.get(room.id);
    if (bot && existing?.version === room.version && existing.seat === bot.seat) return;
    this.cancelBoardBot(room.id);
    if (!bot) return;
    const controller = new AbortController();
    const job: BoardBotJob = {
      version: room.version, seat: bot.seat, controller,
      timer: setTimeout(() => void run(), delay).unref(),
    };
    const run = async () => {
      try {
        const action = state.kind === 'gomoku' && state.undoRequest
          ? { type: 'respondUndo', accept: true } as const
          : await this.boardEvaluator.evaluate({ state, level: bot.level }, controller.signal);
        if (this.boardBots.get(room.id) !== job) return;
        this.boardBots.delete(room.id);
        if (action) this.commitBoardBot(room.id, job, action);
        else this.syncBoardBot(room, state, bots, 2_000);
      } catch (error) {
        const current = this.boardBots.get(room.id);
        if (controller.signal.aborted || (current && current !== job)) return;
        this.boardBots.delete(room.id);
        console.error(JSON.stringify({ level: 'error', event: 'board_bot_action', message: error instanceof Error ? error.message : 'unknown error' }));
        this.syncBoardBot(room, state, bots, 2_000);
      }
    };
    this.boardBots.set(room.id, job);
  }

  private commitBoardBot(roomId: string, job: BoardBotJob, action: SoloAction): void {
    const committed = this.database.transaction(() => {
      const room = this.getRoom(roomId);
      if (this.closed || !room || room.status !== 'active' || room.version !== job.version) return false;
      const members = this.getMembers(roomId);
      if (!members.length || !members.every(({ session_id }) => this.isOnline(session_id))) return false;
      const state = parseGameState(room);
      if (!isBoardBotState(state) || nextBoardBot(state, this.getBoardBots(room))?.seat !== job.seat) return false;
      const nowMs = Date.now();
      if (this.finishExpiredGomoku(room, state, nowMs)) return true;
      const next = validateAndAdvance(state, job.seat, action, nowMs);
      if (!next.ok) throw new Error(`invalid board bot action: ${next.message}`);
      if (!next.result.ok) throw new Error(`invalid board bot action: ${next.result.error.code}`);
      this.persistGameAdvance(room, next.result.state, nowMs);
      return true;
    });
    if (committed) this.emitSnapshots(roomId);
  }

  private nextPokerBot(state: TexasHoldemState, bots: BotSeat[]): BotSeat | undefined {
    if (state.phase === 'hand-complete') return bots.find(({ seat }) =>
      state.players.some((player) => player.seat === seat && !player.eliminated) && !state.nextHandReadySeats.includes(seat));
    return bots.find(({ seat }) => seat === state.turn);
  }

  private cancelPokerBot(roomId: string) {
    clearTimeout(this.pokerBots.get(roomId)?.timer);
    this.pokerBots.delete(roomId);
  }

  private syncPokerBot(room: RoomRow, state: TexasHoldemState, bots: BotSeat[]) {
    const bot = room.status === 'active' && !this.closed ? this.nextPokerBot(state, bots) : undefined;
    const existing = this.pokerBots.get(room.id);
    if (bot && existing && matchesPokerBotJob(room, state, existing, bot.seat)) return;
    if (existing) this.cancelPokerBot(room.id);
    if (!bot) return;
    const observation = observePokerTurn(texasHoldemDefinition.viewFor(state, bot.seat, Date.now()));
    let decision: PokerDecision | undefined;
    if (observation) void Promise.resolve().then(() => this.pokerEvaluator.evaluate(observation, bot.level))
      .then((value) => { decision = value; }, () => {});
    const job: PokerBotJob = {
      round: room.round_no, hand: state.handNumber, sequence: state.actionSequence, phase: state.phase, seat: bot.seat,
      timer: setTimeout(() => {
        if (this.pokerBots.get(room.id) !== job) return;
        this.pokerBots.delete(room.id);
        try { this.commitPokerBot(room.id, job, decision?.action); }
        catch (error) {
          console.error(JSON.stringify({ level: 'error', event: 'poker_bot_action', message: error instanceof Error ? error.message : 'unknown error' }));
          this.emitSnapshots(room.id);
        }
      }, randomInt(600, 1001)).unref(),
    };
    this.pokerBots.set(room.id, job);
  }

  private commitPokerBot(roomId: string, job: PokerBotJob, proposed?: TexasHoldemAction) {
    const committed = this.database.transaction(() => {
      const room = this.getRoom(roomId);
      if (this.closed || !room || room.status !== 'active' || room.game_id !== 'texas-holdem') return false;
      const members = this.getMembers(roomId);
      if (!members.length || !members.every(({ session_id }) => this.isOnline(session_id))) return false;
      const state = parseGameState(room);
      if (state?.kind !== 'texas-holdem' || !matchesPokerBotJob(room, state, job, this.nextPokerBot(state, this.getPokerBots(roomId))?.seat)) return false;
      const observation = observePokerTurn(texasHoldemDefinition.viewFor(state, job.seat, Date.now()));
      const fallback = observation ? fallbackPokerAction(observation) : { type: 'readyNextHand' } as const;
      const nowMs = Date.now();
      const result = applyTexasHoldemAction(state, job.seat, proposed ?? fallback, gameRandom);
      const legal = result.ok ? result : applyTexasHoldemAction(state, job.seat, fallback, gameRandom);
      if (!legal.ok) throw new Error(`invalid poker bot action: ${legal.error.code}`);
      this.persistGameAdvance(room, legal.state, nowMs);
      this.transferMultiplayerHost(roomId);
      return true;
    });
    if (committed) this.emitSnapshots(roomId);
  }

  sendMessage(sessionId: string, command: RoomMessageCommand): CommandAck {
    return this.saveMessage(sessionId, command, command.content);
  }

  canAccessRoomVoice(sessionId: string, roomId: string): boolean {
    return Boolean(this.getMember(roomId, sessionId));
  }

  sendVoiceMessage(sessionId: string, command: RoomVoiceRequest, voice: StoredVoice): CommandAck {
    return this.saveMessage(sessionId, command, '语音消息', voice);
  }

  readVoiceMessage(sessionId: string, command: RoomVoiceRequest): StoredVoice | null {
    const row = this.database.raw.prepare(`
      SELECT v.mime_type, v.duration_ms, v.data FROM room_voice_messages v
      JOIN room_messages m ON m.message_id=v.message_id
      JOIN room_members member ON member.room_id=m.room_id AND member.session_id=?
      WHERE m.room_id=? AND m.message_id=?
    `).get(sessionId, command.roomId, command.messageId) as
      { mime_type: VoiceType; duration_ms: number; data: Uint8Array } | undefined;
    return row ? { mimeType: row.mime_type, durationMs: row.duration_ms, data: row.data } : null;
  }

  private saveMessage(sessionId: string, command: RoomVoiceRequest, rawContent: string, voice?: StoredVoice): CommandAck {
    const event = voice ? 'room:voice:send' : 'room:message:send';
    const room = this.getRoom(command.roomId);
    if (!room) return errorAck(event, command.messageId, 'ROOM_NOT_FOUND', '房间不存在');
    const member = this.getMember(command.roomId, sessionId);
    if (!member) return errorAck(event, command.messageId, 'NOT_A_MEMBER', '你不在这个房间');
    const content = voice ? rawContent : normalizeRoomMessage(rawContent);
    if (!content) return errorAck(event, command.messageId, 'INVALID_MESSAGE', '消息需为 1–100 个可见字符，且不能包含控制字符');
    let message: RoomMessage | null = null;
    const result = this.database.transaction((): CommandAck => {
      const existing = this.database.raw.prepare(`
        SELECT m.room_id, m.sender_session_id, m.content, v.mime_type, v.duration_ms
        FROM room_messages m LEFT JOIN room_voice_messages v ON m.message_id=v.message_id
        WHERE m.message_id=?
      `).get(command.messageId) as {
        room_id: string; sender_session_id: string; content: string; mime_type: VoiceType | null; duration_ms: number | null;
      } | undefined;
      if (existing) {
        if (existing.room_id === command.roomId && existing.sender_session_id === sessionId && existing.content === content &&
          existing.mime_type === (voice?.mimeType ?? null) && existing.duration_ms === (voice?.durationMs ?? null)) {
          const stored = voice && this.database.raw.prepare('SELECT data FROM room_voice_messages WHERE message_id=?')
            .get(command.messageId) as { data: Uint8Array } | undefined;
          if (!voice || (stored && Buffer.from(stored.data).equals(voice.data))) {
            return { ok: true, roomId: command.roomId, version: room.version };
          }
        }
        return errorAck(event, command.messageId, 'MESSAGE_ID_REUSED', '同一个消息编号不能用于不同内容');
      }

      const sentAtMs = Date.now();
      this.database.raw.prepare(`
        INSERT INTO room_messages(message_id, room_id, sender_session_id, seat, nickname, content, sent_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(command.messageId, command.roomId, sessionId, member.seat, member.nickname, content, sentAtMs);
      if (voice) this.database.raw.prepare(`
        INSERT INTO room_voice_messages(message_id, mime_type, duration_ms, data) VALUES (?, ?, ?, ?)
      `).run(command.messageId, voice.mimeType, voice.durationMs, voice.data);
      this.database.raw.prepare(`
        DELETE FROM room_messages
        WHERE room_id=? AND sequence NOT IN (
          SELECT sequence FROM room_messages WHERE room_id=? ORDER BY sequence DESC LIMIT 100
        )
      `).run(command.roomId, command.roomId);
      message = {
        messageId: command.messageId,
        roomId: command.roomId,
        seat: member.seat,
        nickname: member.nickname,
        content,
        sentAtMs,
        ...(voice && { voice: { durationMs: voice.durationMs } }),
      };
      return { ok: true, roomId: command.roomId, version: room.version };
    });
    const sentMessage = message as RoomMessage | null;
    if (sentMessage) {
      for (const recipient of this.getMembers(room.id)) {
        for (const socketId of this.connections.get(recipient.session_id) ?? []) {
          this.io.to(socketId).emit('room:message', { ...sentMessage, isMine: recipient.session_id === sessionId });
        }
      }
    }
    return result;
  }

  sweep(nowMs = Date.now()): void {
    const expiredDisconnects = this.database.raw.prepare(`
      SELECT DISTINCT room_id FROM room_members
      WHERE disconnect_deadline_ms IS NOT NULL AND disconnect_deadline_ms<=?
    `).all(nowMs) as Array<{ room_id: string }>;
    for (const item of expiredDisconnects) this.resolveExpiredDisconnect(item.room_id, nowMs);

    const restartExpired = this.database.raw.prepare(`
      SELECT id FROM rooms WHERE status='paused' AND pause_reason='restart' AND restart_deadline_ms<=?
    `).all(nowMs) as Array<{ id: string }>;
    for (const item of restartExpired) this.resolveExpiredRestart(item.id, nowMs);

    // The same scheduled wake-up column covers a Gomoku turn and a 24-point round.
    const timedOut = this.database.raw.prepare(`SELECT * FROM rooms WHERE game_id='gomoku'
      AND status='active' AND next_round_at_ms<=?`).all(nowMs) as RoomRow[];
    for (const room of timedOut) {
      const state = parseGameState(room);
      if (state && this.finishExpiredGomoku(room, state, nowMs)) this.emitSnapshots(room.id);
    }
    const activeTwentyFour = this.database.raw.prepare("SELECT * FROM rooms WHERE status='active' AND game_id='twenty-four'").all() as RoomRow[];
    for (const room of activeTwentyFour) {
      const state = parseGameState(room);
      if (state?.kind !== 'twenty-four') continue;
      if (state.phase === 'answering' && nowMs >= state.deadlineAtMs) {
        const expired = expireTwentyFourRound(state, nowMs);
        this.database.raw.prepare('UPDATE rooms SET state_json=?, state_schema_version=?, version=version+1, next_round_at_ms=?, last_activity_ms=? WHERE id=?')
          .run(serializeGameState(expired), twentyFourDefinition.stateSchemaVersion, nowMs + REVEAL_MS, nowMs, room.id);
        this.emitSnapshots(room.id);
      }
    }

    const roundsReady = this.database.raw.prepare(`
      SELECT * FROM rooms WHERE status='active' AND game_id='twenty-four'
        AND next_round_at_ms IS NOT NULL AND next_round_at_ms<=?
    `).all(nowMs) as RoomRow[];
    for (const room of roundsReady) {
      const state = parseGameState(room);
      if (state?.kind !== 'twenty-four' || state.phase !== 'revealing') continue;
      const excluded = new Set([state.cards.map((card) => card.rank).sort((a, b) => a - b).join('-')]);
      const next = drawSolvableCards(gameRandom, excluded);
      const advanced = startNextTwentyFourRound(state, next.cards, next.solution, nowMs);
      this.database.raw.prepare(`
        UPDATE rooms SET state_json=?, state_schema_version=?, version=version+1, round_no=round_no+1,
          next_round_at_ms=NULL, last_activity_ms=? WHERE id=?
      `).run(serializeGameState(advanced), twentyFourDefinition.stateSchemaVersion, nowMs, room.id);
      this.emitSnapshots(room.id);
    }

    const expiredRooms = this.database.raw.prepare(`
      SELECT r.id, m.session_id AS practice_owner FROM rooms r
      LEFT JOIN room_members m ON m.room_id=r.id AND m.seat=r.practice_seat
      WHERE r.status IN ('waiting', 'finished') AND r.cleanup_at_ms<=? AND NOT ${FINISHED_POKER_RESTART_VOTE}
    `).all(nowMs) as Array<{ id: string; practice_owner: string | null }>;
    for (const room of expiredRooms) {
      if (!room.practice_owner || !this.isOnline(room.practice_owner)) this.closeRoom(room.id, 'room_expired');
    }
    this.database.raw.prepare(`
      DELETE FROM guest_sessions
      WHERE expires_at_ms<=? AND id NOT IN (SELECT session_id FROM room_members)
    `).run(nowMs);
  }

  emitSnapshots(roomId: string): void {
    const room = this.getRoom(roomId);
    if (!room) return;
    const members = this.getMembers(roomId);
    const nowMs = Date.now();
    const state = parseGameState(room);
    const bots = room.game_id === 'texas-holdem' ? this.getPokerBots(roomId) : undefined;
    const boardBots = this.getBoardBots(room);
    if (state?.kind === 'texas-holdem' && bots) this.syncPokerBot(room, state, bots);
    else if (this.pokerBots.has(roomId)) this.cancelPokerBot(roomId);
    if (isBoardBotState(state)) this.syncBoardBot(room, state, boardBots);
    else this.cancelBoardBot(roomId);
    for (const member of members) {
      const roomSnapshot = this.roomSnapshot(room, state, members, member.seat, nowMs, bots, boardBots);
      const gameSnapshot: GameSnapshot | null = state ? {
        roomId: room.id,
        gameId: room.game_id,
        version: room.version,
        status: room.status,
        mySeat: member.seat,
        view: viewForPlayer(state, member.seat, nowMs, room.status === 'paused' ? room.paused_remaining_ms : null),
        serverTimeMs: nowMs,
      } : null;
      for (const socketId of this.connections.get(member.session_id) ?? []) {
        this.io.to(socketId).emit('room:snapshot', roomSnapshot);
        this.io.to(socketId).emit('presence:update', roomSnapshot);
        if (gameSnapshot) this.io.to(socketId).emit('game:snapshot', gameSnapshot);
      }
    }
  }

  private roomSnapshot(room: RoomRow, state: GameState | null, members: MemberRow[], mySeat: PlayerSeat, nowMs: number, bots?: BotSeat[], boardBots?: BoardBotSeat[]): RoomSnapshot {
    return {
      roomId: room.id,
      code: room.code,
      gameId: room.game_id,
      status: room.status,
      version: room.version,
      hostSeat: room.host_seat,
      mySeat,
      practiceSeat: room.practice_seat,
      members: members.map((member) => ({
        seat: member.seat,
        nickname: member.nickname,
        ready: member.ready === 1,
        rematchReady: member.rematch_ready === 1,
        online: this.isOnline(member.session_id),
        disconnectedAtMs: member.disconnected_at_ms,
        disconnectDeadlineMs: member.disconnect_deadline_ms,
      })),
      ...(room.game_id === 'texas-holdem' ? { botSeats: bots ?? this.getPokerBots(room.id), pokerAdviceEnabled: Boolean(room.poker_advice_enabled) } : {}),
      ...(canRestartPoker(state, members) ? { pokerRestart: storedPokerRestart(room) ?? { round: room.round_no, proposal: null } } : {}),
      ...(supportsBoardBots(room.game_id) ? { boardBotSeats: boardBots ?? this.getBoardBots(room) } : {}),
      pauseReason: room.pause_reason,
      restartDeadlineMs: room.restart_deadline_ms,
      serverTimeMs: nowMs,
    };
  }

  private emitSnapshotsToSession(roomId: string, sessionId: string): void {
    const room = this.getRoom(roomId);
    const member = room ? this.getMember(roomId, sessionId) : undefined;
    if (!room || !member) return;
    const members = this.getMembers(roomId);
    const nowMs = Date.now();
    const state = parseGameState(room);
    const roomSnapshot = this.roomSnapshot(room, state, members, member.seat, nowMs);
    for (const socketId of this.connections.get(sessionId) ?? []) {
      this.io.to(socketId).emit('room:snapshot', roomSnapshot);
      if (state) {
        this.io.to(socketId).emit('game:snapshot', {
          roomId,
          gameId: room.game_id,
          version: room.version,
          status: room.status,
          mySeat: member.seat,
          view: viewForPlayer(state, member.seat, nowMs, room.status === 'paused' ? room.paused_remaining_ms : null),
          serverTimeMs: nowMs,
        });
      }
    }
  }

  private emitMessageHistoryToSession(roomId: string, sessionId: string): void {
    const messages = this.database.raw.prepare(`
      SELECT m.message_id, m.room_id, m.sender_session_id, m.seat, m.nickname, m.content, m.sent_at_ms, v.duration_ms
      FROM room_messages m LEFT JOIN room_voice_messages v ON m.message_id=v.message_id
      WHERE m.room_id=? ORDER BY m.sequence ASC
    `).all(roomId) as Array<{
      message_id: string;
      sender_session_id: string;
      room_id: string;
      seat: PlayerSeat;
      nickname: string;
      content: string;
      sent_at_ms: number;
      duration_ms: number | null;
    }>;
    const payload = {
      roomId,
      messages: messages.map((item): RoomMessage => ({
        messageId: item.message_id,
        roomId: item.room_id,
        seat: item.seat,
        nickname: item.nickname,
        content: item.content,
        sentAtMs: item.sent_at_ms,
        isMine: item.sender_session_id === sessionId,
        ...(item.duration_ms !== null && { voice: { durationMs: item.duration_ms } }),
      })),
    };
    for (const socketId of this.connections.get(sessionId) ?? []) {
      this.io.to(socketId).emit('room:message:history', payload);
    }
  }

  private handleReconnect(sessionId: string, roomId: string, nowMs: number): void {
    this.resolveExpiredDisconnect(roomId, nowMs);
    this.resolveExpiredRestart(roomId, nowMs);
    this.database.transaction(() => {
      let room = this.getRoom(roomId);
      if (!room || (room.status === 'finished' && room.game_id !== 'splendor' && room.game_id !== 'texas-holdem')) return;
      this.database.raw.prepare(`
        UPDATE room_members SET disconnected_at_ms=NULL, disconnect_deadline_ms=NULL,
          disconnect_order=NULL, restart_rejoined_at_ms=? WHERE room_id=? AND session_id=?
      `).run(room.pause_reason === 'restart' ? nowMs : null, roomId, sessionId);
      room = this.getRoom(roomId);
      if (!room || room.status !== 'paused') return;
      const members = this.getMembers(roomId);
      if (!members.every((member) => this.isOnline(member.session_id))) return;
      if (room.pause_reason === 'restart' && !members.every((member) => member.restart_rejoined_at_ms !== null)) return;
      let state = parseGameState(room);
      let nextRoundAtMs: number | null = null;
      if (state?.kind === 'gomoku') {
        nextRoundAtMs = nowMs + (room.paused_remaining_ms ?? GOMOKU_TURN_MS);
        state = { ...state, deadlineAtMs: nextRoundAtMs };
      }
      if (state?.kind === 'twenty-four') {
        if (state.phase === 'answering') {
          state = { ...state, deadlineAtMs: nowMs + (room.paused_remaining_ms ?? 30_000) };
        } else if (state.phase === 'revealing') {
          nextRoundAtMs = nowMs + (room.paused_remaining_ms ?? REVEAL_MS);
        }
      }
      this.database.raw.prepare(`
        UPDATE rooms SET status='active', pause_reason=NULL, paused_remaining_ms=NULL,
          restart_deadline_ms=NULL, next_round_at_ms=?, version=version+1, state_json=?, state_schema_version=?, last_activity_ms=? WHERE id=?
      `).run(nextRoundAtMs, state ? serializeGameState(state) : null, gameStateSchemaVersion(room.game_id), nowMs, roomId);
      this.database.raw.prepare(`
        UPDATE room_members SET disconnected_at_ms=NULL, disconnect_deadline_ms=NULL,
          disconnect_order=NULL, restart_rejoined_at_ms=NULL WHERE room_id=?
      `).run(roomId);
    });
  }

  private transferMultiplayerHost(roomId: string): boolean {
    const room = this.getRoom(roomId);
    if (!room || (room.game_id !== 'splendor' && room.game_id !== 'texas-holdem') || (room.status !== 'waiting' && room.status !== 'finished')) return false;
    const members = this.getMembers(roomId);
    const host = members.find((member) => member.seat === room.host_seat);
    // A finished computer table can still have a vote. An offline host keeps
    // their seat and approval, as when the active table is paused.
    if (host && (this.isOnline(host.session_id) || storedPokerRestart(room)?.proposal)) return false;
    const successor = members.filter((member) => this.isOnline(member.session_id))
      .sort((a, b) => a.joined_at_ms - b.joined_at_ms || a.seat - b.seat)[0];
    if (!successor || successor.seat === room.host_seat) return false;
    this.database.raw.prepare(`UPDATE rooms SET host_seat=?,
      poker_restart_json=CASE WHEN json_type(poker_restart_json, '$.proposal')='object' THEN NULL ELSE poker_restart_json END
      WHERE id=?`).run(successor.seat, roomId);
    return true;
  }

  private resolveExpiredDisconnect(roomId: string, nowMs: number): void {
    const room = this.getRoom(roomId);
    if (!room || room.status !== 'paused' || room.pause_reason !== 'disconnect') return;
    const expired = this.database.raw.prepare(`
      SELECT * FROM room_members WHERE room_id=? AND disconnect_deadline_ms IS NOT NULL
        AND disconnect_deadline_ms<=? ORDER BY disconnect_deadline_ms ASC, disconnect_order ASC LIMIT 1
    `).get(roomId, nowMs) as MemberRow | undefined;
    if (!expired || this.isOnline(expired.session_id)) return;
    this.finishWithLoser(room, expired.seat, 'disconnect_forfeit', nowMs);
    this.transferMultiplayerHost(roomId);
    this.emitSnapshots(roomId);
  }

  private resolveExpiredRestart(roomId: string, nowMs: number): void {
    const room = this.getRoom(roomId);
    if (!room || room.status !== 'paused' || room.pause_reason !== 'restart'
      || room.restart_deadline_ms === null || room.restart_deadline_ms > nowMs) return;
    const state = parseGameState(room);
    const finishedState = state ? finishStateAfterRestartTimeout(state) : null;
    this.database.raw.prepare(`
      UPDATE rooms SET status='finished', state_json=?, state_schema_version=?, pause_reason=NULL, paused_remaining_ms=NULL,
        restart_deadline_ms=NULL, next_round_at_ms=NULL, finish_reason='restart_timeout', poker_restart_json=NULL,
        version=version+1, cleanup_at_ms=?, last_activity_ms=? WHERE id=?
    `).run(finishedState ? serializeGameState(finishedState) : null, gameStateSchemaVersion(room.game_id), nowMs + FINISHED_TTL_MS, nowMs, roomId);
    this.transferMultiplayerHost(roomId);
    this.emitSnapshots(roomId);
  }

  private finishExpiredGomoku(room: RoomRow, state: GameState, nowMs: number, asOf = nowMs): boolean {
    if (room.status !== 'active' || state.kind !== 'gomoku') return false;
    const expired = expireGomokuTurn(state, asOf);
    if (expired === state) return false;
    this.database.raw.prepare(`UPDATE rooms SET status='finished', state_json=?, state_schema_version=?,
      finish_reason='game_result', next_round_at_ms=NULL, version=version+1, last_activity_ms=?, cleanup_at_ms=? WHERE id=?`)
      .run(serializeGameState(expired), gomokuDefinition.stateSchemaVersion, nowMs, nowMs + FINISHED_TTL_MS, room.id);
    return true;
  }

  private finishWithLoser(room: RoomRow, loser: PlayerSeat, reason: string, nowMs: number): void {
    this.database.transaction(() => {
      if (this.persistForfeit(room, parseGameState(room), loser, reason, nowMs)) this.transferMultiplayerHost(room.id);
    });
  }

  private persistForfeit(room: RoomRow, state: GameState | null, loser: PlayerSeat, reason: string, nowMs: number): boolean {
    if (state && this.finishExpiredGomoku(room, state, nowMs)) return false;
    const finishedState = state ? finishStateByForfeit(state, loser, reason === 'left_room' ? 'leave' : 'disconnect') : null;
    this.database.raw.prepare(`
      UPDATE rooms SET status='finished', state_json=?, state_schema_version=?, pause_reason=NULL, paused_remaining_ms=NULL,
        restart_deadline_ms=NULL, next_round_at_ms=NULL, finish_reason=?, poker_restart_json=NULL, version=version+1,
        last_activity_ms=?, cleanup_at_ms=? WHERE id=?
    `).run(finishedState ? serializeGameState(finishedState) : null, gameStateSchemaVersion(room.game_id), reason, nowMs, nowMs + FINISHED_TTL_MS, room.id);
    this.database.raw.prepare(`
      UPDATE room_members SET disconnect_deadline_ms=NULL, disconnect_order=NULL WHERE room_id=?
    `).run(room.id);
    return true;
  }

  private closeRoom(roomId: string, code: string): void {
    this.cancelPokerBot(roomId);
    this.cancelBoardBot(roomId);
    this.io.to(roomId).emit('command:error', {
      commandId: null,
      event: 'room:closed',
      code,
      message: code === 'room_expired' ? '房间因长时间无操作已关闭' : '房间已经关闭',
      retryable: false,
      roomId,
    });
    const members = this.getMembers(roomId);
    this.database.raw.prepare('DELETE FROM rooms WHERE id=?').run(roomId);
    for (const member of members) this.leaveSessionSockets(member.session_id, roomId);
  }

  private findActiveMembership(sessionId: string, excludingRoomId: string | null = null): { room_id: string; code: string } | undefined {
    return this.database.raw.prepare(`
      SELECT r.id AS room_id, r.code FROM rooms r JOIN room_members m ON m.room_id=r.id
      WHERE m.session_id=? AND r.id IS NOT ? AND (r.status IN ('waiting', 'active', 'paused')
        OR (r.status='finished' AND r.game_id='splendor') OR ${FINISHED_POKER_RESTART_VOTE})
      LIMIT 1
    `).get(sessionId, excludingRoomId) as { room_id: string; code: string } | undefined;
  }

  private getRoom(roomId: string): RoomRow | undefined {
    return this.database.raw.prepare('SELECT * FROM rooms WHERE id=?').get(roomId) as RoomRow | undefined;
  }

  private getMembers(roomId: string): MemberRow[] {
    return this.database.raw.prepare('SELECT * FROM room_members WHERE room_id=? ORDER BY seat').all(roomId) as MemberRow[];
  }

  private getMember(roomId: string, sessionId: string): MemberRow | undefined {
    return this.database.raw.prepare('SELECT * FROM room_members WHERE room_id=? AND session_id=?').get(roomId, sessionId) as MemberRow | undefined;
  }

  private isOnline(sessionId: string): boolean {
    return (this.connections.get(sessionId)?.size ?? 0) > 0;
  }

  private joinSessionSockets(sessionId: string, roomId: string): void {
    for (const socketId of this.connections.get(sessionId) ?? []) void this.io.sockets.sockets.get(socketId)?.join(roomId);
  }

  private leaveSessionSockets(sessionId: string, roomId: string): void {
    for (const socketId of this.connections.get(sessionId) ?? []) void this.io.sockets.sockets.get(socketId)?.leave(roomId);
  }
}
