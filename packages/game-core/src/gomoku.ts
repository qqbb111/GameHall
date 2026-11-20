import { isExactObject, otherPlayer, ruleError, type ApplyResult, type GameDefinition, type GameResult, type Player } from './types';

export const GOMOKU_SIZE = 15;
export const GOMOKU_TURN_MS = 120_000;

export type GomokuCell = Player | null;
export type GomokuMove = { row: number; col: number; player: Player };
type RoomFields = {
  moves: GomokuMove[];
  deadlineAtMs: number | null;
  undoRequest: { requestedBy: Player; count: number } | null;
};

export type GomokuState = {
  kind: 'gomoku';
  phase: 'playing' | 'finished';
  board: GomokuCell[];
  blackPlayer: Player;
  turn: Player;
  moveCount: number;
  lastMove: GomokuMove | null;
  winningLine: Array<{ row: number; col: number }>;
  result: GameResult | null;
} & Partial<RoomFields>;

export type GomokuRoomState = GomokuState & RoomFields;

export type GomokuAction =
  | { type: 'place'; row: number; col: number }
  | { type: 'requestUndo' } | { type: 'cancelUndo' } | { type: 'respondUndo'; accept: boolean }
  | { type: 'resign' };

export function createGomokuState(blackPlayer: Player): GomokuState {
  return {
    kind: 'gomoku',
    phase: 'playing',
    board: Array<GomokuCell>(GOMOKU_SIZE * GOMOKU_SIZE).fill(null),
    blackPlayer,
    turn: blackPlayer,
    moveCount: 0,
    lastMove: null,
    winningLine: [],
    result: null,
  };
}

/** Old rooms saved their final move but no earlier order. Keep that verified suffix. */
export function gomokuRoomState(state: GomokuState): GomokuRoomState {
  return { ...state, moves: state.moves ?? (state.lastMove ? [state.lastMove] : []),
    deadlineAtMs: state.deadlineAtMs ?? null, undoRequest: state.undoRequest ?? null };
}

export function createGomokuRoomState(blackPlayer: Player, nowMs: number): GomokuRoomState {
  return { ...createGomokuState(blackPlayer), moves: [], undoRequest: null, deadlineAtMs: nowMs + GOMOKU_TURN_MS };
}

/** Rewind only moves whose order is known. The input always remains the live position. */
export function gomokuPositionAt(state: GomokuState, moveCount: number): GomokuState | null {
  if (moveCount === state.moveCount) return state;
  const moves = state.moves;
  if (!Number.isInteger(moveCount) || moveCount < 0 || moveCount > state.moveCount || !moves) return null;
  const keep = moves.length - (state.moveCount - moveCount);
  if (keep < 0) return null;
  const board = [...state.board];
  for (const move of moves.slice(keep)) board[indexOf(move.row, move.col)] = null;
  const retained = moves.slice(0, keep);
  return { ...state, board, moves: retained, moveCount, lastMove: retained.at(-1) ?? null,
    turn: moves[keep]!.player, phase: 'playing', result: null, winningLine: [], undoRequest: null, deadlineAtMs: null };
}

export function expireGomokuTurn(state: GomokuState, nowMs: number): GomokuState {
  if (state.phase !== 'playing' || state.deadlineAtMs == null || nowMs < state.deadlineAtMs) return state;
  return { ...state, phase: 'finished', undoRequest: null, deadlineAtMs: null,
    result: { type: 'win', winner: otherPlayer(state.turn), reason: 'timeout' } };
}

function indexOf(row: number, col: number): number {
  return row * GOMOKU_SIZE + col;
}

function inBounds(row: number, col: number): boolean {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < GOMOKU_SIZE && col >= 0 && col < GOMOKU_SIZE;
}

function collectDirection(
  board: GomokuCell[],
  row: number,
  col: number,
  rowStep: number,
  colStep: number,
  player: Player,
): Array<{ row: number; col: number }> {
  const cells: Array<{ row: number; col: number }> = [];
  let currentRow = row + rowStep;
  let currentCol = col + colStep;
  while (inBounds(currentRow, currentCol) && board[indexOf(currentRow, currentCol)] === player) {
    cells.push({ row: currentRow, col: currentCol });
    currentRow += rowStep;
    currentCol += colStep;
  }
  return cells;
}

function findWinningLine(board: GomokuCell[], row: number, col: number, player: Player): Array<{ row: number; col: number }> {
  const directions = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
  for (const [rowStep, colStep] of directions) {
    const before = collectDirection(board, row, col, -rowStep, -colStep, player).reverse();
    const after = collectDirection(board, row, col, rowStep, colStep, player);
    const line = [...before, { row, col }, ...after];
    if (line.length >= 5) return line;
  }
  return [];
}

export function applyGomokuAction(state: GomokuState, actor: Player, action: GomokuAction, nowMs = Date.now()): ApplyResult<GomokuState> {
  if (state.phase !== 'playing') return ruleError('GAME_FINISHED', '本局已经结束');
  const expired = expireGomokuTurn(state, nowMs);
  if (expired !== state) return { ok: false, state: expired, error: { code: 'TURN_EXPIRED', message: '本手行棋时间已到' } };
  if (action.type === 'resign') {
    const winner = otherPlayer(actor);
    return {
      ok: true,
      state: { ...state, ...(state.moves && { deadlineAtMs: null, undoRequest: null }), phase: 'finished', result: { type: 'win', winner, reason: 'resign' } },
    };
  }
  if (action.type === 'requestUndo') {
    if (state.undoRequest) return ruleError('UNDO_PENDING', '已有待处理的悔棋请求');
    const count = actor === state.turn ? 2 : 1;
    if (!state.moves || state.moves.length < count) return ruleError('NO_UNDO', '没有可以撤回的己方落子');
    return { ok: true, state: { ...state, undoRequest: { requestedBy: actor, count } } };
  }
  if (action.type === 'cancelUndo' || action.type === 'respondUndo') {
    const request = state.undoRequest;
    if (!request || (action.type === 'cancelUndo') !== (request.requestedBy === actor)) {
      return ruleError('INVALID_UNDO_RESPONSE', '当前无法处理这次悔棋请求');
    }
    if (action.type === 'respondUndo' && action.accept) {
      const rewind = gomokuPositionAt(state, state.moveCount - request.count);
      if (!rewind) return ruleError('NO_UNDO', '无法恢复这次悔棋的局面');
      return { ok: true, state: { ...rewind, deadlineAtMs: nowMs + GOMOKU_TURN_MS } };
    }
    return { ok: true, state: { ...state, undoRequest: null } };
  }
  if (actor !== state.turn) return ruleError('NOT_YOUR_TURN', '还没轮到你落子');
  if (!inBounds(action.row, action.col)) return ruleError('OUT_OF_BOUNDS', '落子位置超出棋盘');
  const targetIndex = indexOf(action.row, action.col);
  if (state.board[targetIndex] !== null) return ruleError('OCCUPIED', '这里已经有棋子');

  const board = [...state.board];
  board[targetIndex] = actor;
  const moveCount = state.moveCount + 1;
  const winningLine = findWinningLine(board, action.row, action.col, actor);
  const lastMove = { row: action.row, col: action.col, player: actor };
  const result: GameResult | null = winningLine.length >= 5 ? { type: 'win', winner: actor, reason: 'line' }
    : moveCount === GOMOKU_SIZE * GOMOKU_SIZE ? { type: 'draw' } : null;
  const next: GomokuState = { ...state, board, moveCount, lastMove, winningLine, result,
    phase: result ? 'finished' : 'playing', turn: result ? actor : otherPlayer(actor) };
  if (state.moves) {
    next.moves = [...state.moves, lastMove];
    next.undoRequest = null;
    next.deadlineAtMs = result ? null : nowMs + GOMOKU_TURN_MS;
  }
  return { ok: true, state: next };
}

export const gomokuDefinition: GameDefinition<GomokuState, GomokuAction, GomokuState, Player> = {
  id: 'gomoku',
  stateSchemaVersion: 2,
  initialize: (blackPlayer) => createGomokuState(blackPlayer),
  validateAction: (input) => {
    if (isExactObject(input, ['type']) && input.type === 'resign') return { ok: true, action: { type: 'resign' } };
    if (isExactObject(input, ['type']) && (input.type === 'requestUndo' || input.type === 'cancelUndo')) return { ok: true, action: { type: input.type } };
    if (isExactObject(input, ['type', 'accept']) && input.type === 'respondUndo' && typeof input.accept === 'boolean') {
      return { ok: true, action: { type: 'respondUndo', accept: input.accept } };
    }
    if (isExactObject(input, ['type', 'row', 'col']) && input.type === 'place' && Number.isInteger(input.row) && Number.isInteger(input.col)) {
      return { ok: true, action: { type: 'place', row: input.row as number, col: input.col as number } };
    }
    return { ok: false, message: '五子棋操作格式不合法' };
  },
  advance: applyGomokuAction,
  viewFor: (state) => state,
  result: (state) => state.result,
  serialize: (state) => JSON.stringify(state),
  deserialize: (serialized) => JSON.parse(serialized) as GomokuState,
};
