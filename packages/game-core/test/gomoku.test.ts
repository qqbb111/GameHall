import { describe, expect, it } from 'vitest';
import { applyGomokuAction, createGomokuRoomState, createGomokuState, expireGomokuTurn, gomokuPositionAt,
  gomokuRoomState, GOMOKU_SIZE, GOMOKU_TURN_MS, type GomokuAction, type GomokuState, type Player } from '../src';

function play(state: GomokuState, player: 0 | 1, row: number, col: number): GomokuState {
  const result = applyGomokuAction(state, player, { type: 'place', row, col });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.state;
}

const lineCases: Array<Array<[number, number]>> = [
  [[7, 3], [7, 4], [7, 5], [7, 6], [7, 7]],
  [[3, 7], [4, 7], [5, 7], [6, 7], [7, 7]],
  [[3, 3], [4, 4], [5, 5], [6, 6], [7, 7]],
  [[3, 11], [4, 10], [5, 9], [6, 8], [7, 7]],
];

describe('gomoku', () => {
  function advance(state: GomokuState, actor: Player, action: GomokuAction, now = 200): GomokuState {
    const result = applyGomokuAction(state, actor, action, now);
    if (!result.ok) throw new Error(result.error.message);
    return result.state;
  }

  it('keeps time and history in multiplayer; only the other seat can accept an undo', () => {
    const original = createGomokuRoomState(1, 100);
    const one = advance(original, 1, { type: 'place', row: 7, col: 7 });
    const pending = advance(one, 1, { type: 'requestUndo' }, 300);
    expect(pending.deadlineAtMs).toBe(200 + GOMOKU_TURN_MS);
    expect(pending.undoRequest).toEqual({ requestedBy: 1, count: 1 });
    expect(applyGomokuAction(pending, 1, { type: 'respondUndo', accept: true }, 400).ok).toBe(false);
    expect(applyGomokuAction(pending, 0, { type: 'cancelUndo' }, 400).ok).toBe(false);
    expect(advance(pending, 1, { type: 'cancelUndo' })).toEqual(one);
    expect(advance(pending, 0, { type: 'respondUndo', accept: false })).toEqual(one);
    expect(advance(pending, 0, { type: 'respondUndo', accept: true }, 400)).toEqual(createGomokuRoomState(1, 400));
    const two = advance(pending, 0, { type: 'place', row: 7, col: 8 });
    expect(two.undoRequest).toBeNull();
    expect(two.moves?.length).toBe(2);
    expect(gomokuPositionAt(two, 1)).toEqual({ ...one, deadlineAtMs: null });
    const both = advance(two, 1, { type: 'requestUndo' });
    expect(both.undoRequest?.count).toBe(2);
    expect(advance(both, 0, { type: 'respondUndo', accept: true }, 500)).toEqual(createGomokuRoomState(1, 500));
    expect(two.board.filter((cell) => cell !== null)).toHaveLength(2);
  });

  it('settles an expired turn exactly once, including an action on the deadline', () => {
    const state = createGomokuRoomState(1, 32);
    const deadline = 32 + GOMOKU_TURN_MS;
    expect(expireGomokuTurn(state, deadline - 1)).toBe(state);
    const expired = expireGomokuTurn(state, deadline);
    expect(expired).toMatchObject({ phase: 'finished', result: { type: 'win', winner: 0, reason: 'timeout' }, deadlineAtMs: null });
    expect(applyGomokuAction(state, 1, { type: 'place', row: 8, col: 7 }, deadline)).toMatchObject({ ok: false, state: expired });
    expect(expireGomokuTurn(expired, deadline + 100)).toBe(expired);
  });

  it('retains untimed solo saves and preserves only known moves when upgrading an old room', () => {
    const solo = play(play(play(createGomokuState(1), 1, 5, 4), 0, 5, 5), 1, 8, 9);
    expect(solo).not.toHaveProperty('moves');
    expect(expireGomokuTurn(solo, 2 ** 44)).toBe(solo);
    const legacy = gomokuRoomState(solo);
    expect(legacy.moves).toEqual([solo.lastMove]);
    expect(gomokuPositionAt(legacy, 1)).toBeNull();
    expect(gomokuPositionAt(legacy, 2)?.board.filter((cell) => cell !== null)).toHaveLength(2);
    expect(applyGomokuAction(legacy, 0, { type: 'requestUndo' }, 400).ok).toBe(false);
    expect(advance(legacy, 0, { type: 'place', row: 7, col: 8 }, 500).moves).toHaveLength(2);
  });
  it('starts with the chosen black player', () => {
    const state = createGomokuState(1);
    expect(state.turn).toBe(1);
    expect(state.board).toHaveLength(225);
    expect(state.board.every((cell) => cell === null)).toBe(true);
  });

  it.each(lineCases.map((moves) => [moves] as const))('detects all line directions', (moves) => {
    let state = createGomokuState(0);
    for (let index = 0; index < moves.length; index += 1) {
      const [row, col] = moves[index]!;
      state = play(state, 0, row!, col!);
      if (index < moves.length - 1) state = play(state, 1, index, 14);
    }
    expect(state.result).toMatchObject({ type: 'win', winner: 0 });
    expect(state.winningLine.length).toBeGreaterThanOrEqual(5);
  });

  it('accepts an overline as a win', () => {
    const state = createGomokuState(0);
    state.board.splice(0, 6, 0, 0, null, 0, 0, 0);
    state.moveCount = 5;
    const result = applyGomokuAction(state, 0, { type: 'place', row: 0, col: 2 });
    expect(result.ok && result.state.result).toMatchObject({ type: 'win', winner: 0 });
  });

  it('rejects wrong turns, occupied cells and invalid coordinates without mutation', () => {
    const state = createGomokuState(0);
    expect(applyGomokuAction(state, 1, { type: 'place', row: 0, col: 0 })).toMatchObject({ ok: false });
    expect(applyGomokuAction(state, 0, { type: 'place', row: -1, col: 0 })).toMatchObject({ ok: false });
    const after = play(state, 0, 0, 0);
    expect(applyGomokuAction(after, 1, { type: 'place', row: 0, col: 0 })).toMatchObject({ ok: false });
    expect(state.board.every((cell) => cell === null)).toBe(true);
  });

  it('reports a draw when the final legal move creates no line', () => {
    const state = createGomokuState(0);
    for (let row = 0; row < GOMOKU_SIZE; row += 1) {
      for (let col = 0; col < GOMOKU_SIZE; col += 1) {
        const index = row * GOMOKU_SIZE + col;
        state.board[index] = ((row + Math.floor(col / 2)) % 2) as 0 | 1;
      }
    }
    state.board[224] = null;
    state.turn = ((14 + Math.floor(14 / 2)) % 2) as 0 | 1;
    state.moveCount = 224;
    const result = applyGomokuAction(state, state.turn, { type: 'place', row: 14, col: 14 });
    expect(result.ok && result.state.result).toEqual({ type: 'draw' });
  });
});
