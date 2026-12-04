import { describe, expect, it, vi } from 'vitest';
import {
  applyConnectFourAction, applyGomokuAction, applyReversiAction, createConnectFourState, createGomokuState, createReversiState, legalReversiMoves,
  type ConnectFourState, type Player,
} from '@gamehall/game-core';
import { chooseConnectFourMove, chooseGomokuMove, chooseReversiMove, recommendSoloHint } from './solo-ai';
import type { SoloWorkerRequest } from './solo-ai.worker';

function fourAfter(columns: number[]): ConnectFourState {
  let state = createConnectFourState(0);
  for (const col of columns) {
    const result = applyConnectFourAction(state, state.turn, { type: 'drop', col });
    if (!result.ok) throw new Error(result.error.message);
    state = result.state;
  }
  return state;
}

describe('solo computer move search', () => {
  it('轻量 Worker 为执白的玩家返回认真策略的合法五子棋提示', async () => {
    const placed = applyGomokuAction(createGomokuState(1), 1, { type: 'place', row: 7, col: 7 });
    if (!placed.ok) throw new Error('bad fixture');
    const scope = { postMessage: vi.fn(), onmessage: null as null | ((event: MessageEvent<SoloWorkerRequest>) => void) };
    vi.stubGlobal('self', scope);
    try {
      await import('./solo-ai.worker');
      const request: SoloWorkerRequest = { requestId: 1, purpose: 'hint', gameId: 'gomoku', difficulty: 'easy', stateJson: JSON.stringify(placed.state) };
      expect(scope.onmessage).toBeTypeOf('function');
      scope.onmessage!(new MessageEvent('message', { data: request }));
      const action = chooseGomokuMove(placed.state, 'thoughtful');
      expect(applyGomokuAction(placed.state, 0, action)).toMatchObject({ ok: true });
      expect(scope.postMessage).toHaveBeenCalledExactlyOnceWith({ requestId: 1, hint: { action } });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['easy', 'thoughtful'] as const)('五子棋 %s 先取立即胜利并挡住对方五连，保持输入不变', (difficulty) => {
    const build = (moves: Array<[number, number]>) => {
      let state = createGomokuState(0);
      for (const [row, col] of moves) {
        const result = applyGomokuAction(state, state.turn, { type: 'place', row, col });
        if (!result.ok) throw new Error('bad fixture');
        state = result.state;
      }
      return state;
    };
    const win = build([[7, 3], [0, 0], [7, 4], [0, 2], [7, 5], [0, 4], [7, 6], [0, 6]]);
    const original = JSON.stringify(win);
    expect(chooseGomokuMove(win, difficulty)).toEqual({ type: 'place', row: 7, col: 7 });
    expect(JSON.stringify(win)).toBe(original);
    const block = build([[7, 3], [0, 0], [7, 4], [0, 2], [7, 5], [0, 4], [7, 6]]);
    expect(chooseGomokuMove(block, difficulty)).toEqual({ type: 'place', row: 7, col: 7 });
    const opening = createGomokuState(1);
    expect(chooseGomokuMove(opening, difficulty)).toEqual({ type: 'place', row: 7, col: 7 });
  });
  it.each(['easy', 'thoughtful'] as const)('四子连线 %s 先拿立即胜利，也能挡住对方下一步四连', (difficulty) => {
    const win = fourAfter([6, 0, 6, 1, 5, 2, 5]);
    expect(win.turn).toBe(1);
    expect(chooseConnectFourMove(win, difficulty)).toEqual({ type: 'drop', col: 3 });
    const block = fourAfter([0, 6, 1, 6, 2]);
    expect(block.turn).toBe(1);
    expect(chooseConnectFourMove(block, difficulty)).toEqual({ type: 'drop', col: 3 });
  });

  it('四子连线不会投放已满列，且轻松与认真均返回合法步', () => {
    const state = fourAfter([0, 0, 0, 0, 0, 0]);
    for (const difficulty of ['easy', 'thoughtful'] as const) {
      const action = chooseConnectFourMove(state, difficulty);
      expect(action.type).toBe('drop');
      if (action.type === 'drop') expect(state.board[action.col]).toBeNull();
    }
  });

  it.each(['easy', 'thoughtful'] as const)('黑白棋 %s 仅选合法翻转，出现角位时优先抢角', (difficulty) => {
    const initial = createReversiState(0);
    const opening = chooseReversiMove(initial, difficulty);
    expect(opening.type).toBe('placeDisc');
    if (opening.type === 'placeDisc') expect(legalReversiMoves(initial.board, initial.turn)).toContainEqual({ row: opening.row, col: opening.col });

    const board = [...initial.board];
    board[1] = 1 as Player;
    board[2] = 0 as Player;
    const cornerState = { ...initial, board, counts: [3, 3] as [number, number] };
    expect(legalReversiMoves(cornerState.board, 0)).toContainEqual({ row: 0, col: 0 });
    expect(chooseReversiMove(cornerState, difficulty)).toEqual({ type: 'placeDisc', row: 0, col: 0 });
  });

  it('黑白棋对方自动无步时，电脑可连续从纯规则选择下一手直至结算', () => {
    const board = Array<Player | null>(64).fill(1);
    board[0] = null; board[1] = 0; board[63] = null; board[62] = 0;
    const state = { ...createReversiState(0), board, turn: 1 as Player, counts: [2, 60] as [number, number], moveCount: 58 };
    const first = applyReversiAction(state, 1, chooseReversiMove(state, 'easy'));
    expect(first).toMatchObject({ ok: true, state: { phase: 'playing', turn: 1, lastPass: 0 } });
    if (!first.ok) return;
    const second = applyReversiAction(first.state, 1, chooseReversiMove(first.state, 'easy'));
    expect(second).toMatchObject({ ok: true, state: { phase: 'finished', counts: [0, 64], result: { type: 'win', winner: 1 } } });
  });

  it('人类四子提示区分立即连四、挡四与一般估计，且只给合法动作', () => {
    expect(recommendSoloHint(fourAfter([0, 6, 1, 6, 2, 5]))).toEqual({ action: { type: 'drop', col: 3 }, reason: '这步可以立即连成四子。' });
    const block = recommendSoloHint(fourAfter([6, 0, 6, 1, 5, 2]));
    expect(block.action).toEqual({ type: 'drop', col: 3 });
    expect(block.reason).toContain('挡住电脑下一手');
    const opening = recommendSoloHint(createConnectFourState(0));
    expect(opening.reason).toContain('建议考虑');
    expect(opening.action.type).toBe('drop');
    expect(() => recommendSoloHint(createConnectFourState(1))).toThrow('human turn');
  });

  it('人类黑白棋提示只给合法位置与实际翻转数量', () => {
    const state = createReversiState(0);
    const hint = recommendSoloHint(state);
    expect(hint.action.type).toBe('placeDisc');
    if (hint.action.type !== 'placeDisc') return;
    expect(legalReversiMoves(state.board, 0)).toContainEqual({ row: hint.action.row, col: hint.action.col });
    expect(hint.reason).toContain('翻转 1 枚棋子');
  });
});
