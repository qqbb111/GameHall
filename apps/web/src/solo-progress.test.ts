import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyConnectFourAction, applyGomokuAction, applyReversiAction, createConnectFourState, createDotsAndBoxesState, createGomokuState, createReversiState, type ConnectFourState } from '@gamehall/game-core';
import { dotsAfter, openDotsEdges } from './dots-solo';
import { clearSoloDraft, decodeSoloProgress, encodeSoloProgress, readSoloDraft, readSoloProgress, readSoloSnapshot, saveSoloProgress,
  GOMOKU_HISTORY_MAX, SOLO_HISTORY_MAX, SOLO_PROGRESS_MAX_BYTES, soloDraftKey, soloProgressKey, writeSoloDraft, writeSoloProgress, type SoloProgress } from './solo-progress';

function useSerialLocks() {
  let tail = Promise.resolve();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, _options: unknown, callback: () => unknown) => {
    const run = tail.then(callback);
    tail = run.then(() => undefined, () => undefined);
    return run;
  } } });
}

function fourProgress(): SoloProgress {
  const before = createConnectFourState(0);
  const human = applyConnectFourAction(before, 0, { type: 'drop', col: 3 });
  if (!human.ok) throw new Error('bad fixture');
  const computer = applyConnectFourAction(human.state, 1, { type: 'drop', col: 2 });
  if (!computer.ok) throw new Error('bad fixture');
  return { gameId: 'connect-four', state: computer.state, history: [before], difficulty: 'thoughtful', starter: 'human' };
}

function reversiProgress(): SoloProgress {
  const before = createReversiState(0);
  const human = applyReversiAction(before, 0, { type: 'placeDisc', row: 2, col: 3 });
  if (!human.ok) throw new Error('bad fixture');
  return { gameId: 'reversi', state: human.state, history: [before], difficulty: 'easy', starter: 'human' };
}

describe('local solo progress', () => {
  it('仅五子棋可以保存和恢复地狱难度', () => {
    const hell: SoloProgress = { gameId: 'gomoku', state: createGomokuState(0), history: [], gomokuMoves: [], starter: 'human', difficulty: 'hell' };
    expect(decodeSoloProgress('gomoku', encodeSoloProgress(hell))).toEqual(hell);
    const other = fourProgress();
    expect(() => encodeSoloProgress({ ...other, difficulty: 'hell' })).toThrow();
    const record = { ...JSON.parse(encodeSoloProgress(other)), difficulty: 'hell' };
    expect(() => decodeSoloProgress('connect-four', JSON.stringify(record))).toThrow();
  });
  it.each(['human', 'computer'] as const)('五子棋 %s 先手长局保持有界悔棋历史，并拒绝伪造走法与终局', (starter) => {
    let state = createGomokuState(starter === 'human' ? 0 : 1);
    const history: SoloProgress['history'] = [], gomokuMoves: Array<{ row: number; col: number }> = [];
    for (let step = 0; step < 84; step++) {
      if (state.turn === 0) {
        history.push(state);
        if (history.length > GOMOKU_HISTORY_MAX) history.shift();
      }
      let next = null;
      for (let index = 0; index < 225; index++) {
        if (state.board[index] !== null) continue;
        const move = { row: Math.floor(index / 15), col: index % 15 };
        const result = applyGomokuAction(state, state.turn, { type: 'place', ...move });
        if (result.ok && result.state.phase === 'playing') { next = { state: result.state, move }; break; }
      }
      if (!next) throw new Error('no long-game move');
      state = next.state;
      gomokuMoves.push(next.move);
    }
    const progress: SoloProgress = { gameId: 'gomoku', state, history, gomokuMoves, starter, difficulty: 'easy' };
    const encoded = encodeSoloProgress(progress);
    expect(encoded.length).toBeLessThan(SOLO_PROGRESS_MAX_BYTES);
    expect(decodeSoloProgress('gomoku', encoded)).toEqual(progress);
    let rewound = progress;
    for (let remaining = GOMOKU_HISTORY_MAX - 1; remaining >= 0; remaining--) {
      const previous = rewound.history.at(-1);
      if (!previous || previous.kind !== 'gomoku') throw new Error('bad undo fixture');
      rewound = { ...rewound, state: previous, history: rewound.history.slice(0, -1),
        gomokuMoves: gomokuMoves.slice(0, previous.moveCount), gomokuRedo: gomokuMoves.slice(previous.moveCount) };
      expect(rewound.history).toHaveLength(remaining);
      expect(decodeSoloProgress('gomoku', encodeSoloProgress(rewound))).toEqual(rewound);
    }
    const record = JSON.parse(encoded) as Record<string, unknown>;
    const rewoundRecord = JSON.parse(encodeSoloProgress(rewound));
    const { gomokuRedo, ...played } = rewound;
    for (const invalid of [false, [played.gomokuMoves![0]], [...gomokuRedo!, { row: 0, col: 0 }]]) {
      expect(decodeSoloProgress('gomoku', JSON.stringify({ ...rewoundRecord, gomokuRedo: invalid }))).toEqual(played);
    }
    expect(() => decodeSoloProgress('connect-four', encoded)).toThrow();
    expect(() => decodeSoloProgress('gomoku', JSON.stringify({ ...record, state: JSON.stringify({ ...state, turn: state.turn === 0 ? 1 : 0 }) }))).toThrow();
    expect(() => decodeSoloProgress('gomoku', JSON.stringify({ ...record, gomokuMoves: [...gomokuMoves, gomokuMoves[0]] }))).toThrow();
    expect(() => decodeSoloProgress('gomoku', JSON.stringify({ ...record, history: [...history.slice(1), history[0]].map((snapshot) => JSON.stringify(snapshot)) }))).toThrow();
  });
  afterEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); Reflect.deleteProperty(navigator, 'locks'); vi.restoreAllMocks(); });

  it('两款棋独立 roundtrip，悔棋前状态与电脑回合原样恢复', () => {
    const four = fourProgress(), reversi = reversiProgress();
    expect(saveSoloProgress(four)).toBe(true);
    expect(saveSoloProgress(reversi)).toBe(true);
    expect(readSoloProgress('connect-four')).toEqual({ kind: 'valid', progress: four });
    expect(readSoloProgress('reversi')).toEqual({ kind: 'valid', progress: reversi });
    expect((four.history[0] as ConnectFourState | undefined)?.moveCount).toBe(0);
    expect(reversi.state.turn).toBe(1);
    expect(soloProgressKey('connect-four')).not.toBe(soloProgressKey('reversi'));
  });

  it('点格棋逐边重放核对整局、真实人类历史前缀并与旧两键隔离', () => {
    const first = createDotsAndBoxesState(0);
    let state = first;
    const trace: ReturnType<typeof openDotsEdges> = [];
    const history: SoloProgress['history'] = [];
    while (state.phase === 'playing') {
      const edge = openDotsEdges(state)[0]!;
      if (state.turn === 0) history.push(state);
      trace.push(edge);
      state = dotsAfter(state, edge);
    }
    const progress: SoloProgress = { gameId: 'dots-and-boxes', state, history, trace, difficulty: 'thoughtful', starter: 'human' };
    expect(state.edgeCount).toBe(24);
    expect(state.scores[0] + state.scores[1]).toBe(9);
    expect(decodeSoloProgress('dots-and-boxes', encodeSoloProgress(progress))).toEqual(progress);
    expect(soloProgressKey('dots-and-boxes')).not.toBe(soloProgressKey('connect-four'));
    expect(soloProgressKey('dots-and-boxes')).not.toBe(soloProgressKey('reversi'));
    const raw = JSON.parse(encodeSoloProgress(progress)) as Record<string, unknown>;
    const badState = { ...state, scores: [9, 0], boxes: Array(9).fill(0) };
    const wrongHistory = [...history]; wrongHistory[0] = createDotsAndBoxesState(1);
    const invalid = [
      { ...raw, state: JSON.stringify(badState) },
      { ...raw, state: JSON.stringify({ ...state, phase: 'playing', result: null }) },
      { ...raw, state: JSON.stringify({ ...state, lastBoxes: [] }) },
      { ...raw, trace: [...trace.slice(0, -1), trace[0]] },
      { ...raw, trace: [...trace, trace[0]] },
      { ...raw, history: wrongHistory.map((snapshot) => JSON.stringify(snapshot)) },
      { ...raw, history: history.slice(1).map((snapshot) => JSON.stringify(snapshot)) },
    ];
    for (const record of invalid) expect(() => decodeSoloProgress('dots-and-boxes', JSON.stringify(record))).toThrow();
    expect(() => encodeSoloProgress({ ...progress, trace: [...trace, { type: 'resign' } as never] })).toThrow();
  });

  it('已结束棋局也能恢复为可查看棋盘', () => {
    const first = createConnectFourState(0);
    let state = first;
    for (const col of [0, 6, 1, 6, 2, 5, 3]) {
      const result = applyConnectFourAction(state, state.turn, { type: 'drop', col });
      if (!result.ok) throw new Error('bad fixture');
      state = result.state;
    }
    expect(state.phase).toBe('finished');
    const progress: SoloProgress = { gameId: 'connect-four', state, history: [], difficulty: 'easy', starter: 'human' };
    expect(decodeSoloProgress('connect-four', encodeSoloProgress(progress))).toEqual(progress);
  });

  it('未知版本、错游戏、错先手、损坏核心状态、乱序/过长历史和超大记录安全拒绝', () => {
    const base = JSON.parse(encodeSoloProgress(fourProgress())) as Record<string, unknown>;
    const invalid = [
      { ...base, version: 2 },
      { ...base, gameId: 'reversi' },
      { ...base, starter: 'computer' },
      { ...base, state: JSON.stringify({ kind: 'connect-four', board: [] }) },
      { ...base, history: [base.state, base.state] },
      { ...base, history: Array(SOLO_HISTORY_MAX + 1).fill(base.history) },
    ];
    for (const value of invalid) expect(() => decodeSoloProgress('connect-four', JSON.stringify(value))).toThrow();
    expect(() => decodeSoloProgress('connect-four', 'x'.repeat(SOLO_PROGRESS_MAX_BYTES + 1))).toThrow();
    window.localStorage.setItem(soloProgressKey('connect-four'), JSON.stringify({ ...base, version: 2 }));
    expect(readSoloProgress('connect-four')).toEqual({ kind: 'invalid' });
    window.localStorage.removeItem(soloProgressKey('connect-four'));
    expect(readSoloProgress('connect-four')).toEqual({ kind: 'empty' });
  });

  it('拒绝联机核心可解码但单人不可达的四连棋盘或错误棋色数量', () => {
    const first = createConnectFourState(0);
    let state = first;
    for (const col of [0, 6, 1, 6, 2, 5, 3]) {
      const result = applyConnectFourAction(state, state.turn, { type: 'drop', col });
      if (!result.ok) throw new Error('bad fixture');
      state = result.state;
    }
    const won = JSON.parse(encodeSoloProgress({ gameId: 'connect-four', state, history: [], difficulty: 'easy', starter: 'human' })) as Record<string, unknown>;
    const falsePlaying = { ...state, phase: 'playing', result: null, turn: 1, winningLine: [] };
    expect(() => decodeSoloProgress('connect-four', JSON.stringify({ ...won, state: JSON.stringify(falsePlaying) }))).toThrow();
    const wrongColors = fourProgress();
    if (wrongColors.state.kind !== 'connect-four') throw new Error('bad fixture');
    const board = [...wrongColors.state.board]; board[37] = 0;
    expect(() => decodeSoloProgress('connect-four', JSON.stringify({ ...won, state: JSON.stringify({ ...wrongColors.state, board }) }))).toThrow();
  });

  it('黑白棋自动跳过与自然终局可恢复；无合法步、计数不符和错误比分拒绝', () => {
    const board = Array<0 | 1 | null>(64).fill(0);
    board[0] = null; board[1] = 1; board[63] = null; board[62] = 1;
    const near = { ...createReversiState(0), board, counts: [60, 2] as [number, number], moveCount: 58 };
    const first = applyReversiAction(near, 0, { type: 'placeDisc', row: 0, col: 0 });
    if (!first.ok) throw new Error('bad fixture');
    const progress: SoloProgress = { gameId: 'reversi', state: first.state, history: [], difficulty: 'easy', starter: 'human' };
    expect(decodeSoloProgress('reversi', encodeSoloProgress(progress)).state).toEqual(first.state);
    const final = applyReversiAction(first.state, 0, { type: 'placeDisc', row: 7, col: 7 });
    if (!final.ok) throw new Error('bad fixture');
    expect(decodeSoloProgress('reversi', encodeSoloProgress({ ...progress, state: final.state })).state).toEqual(final.state);
    const raw = JSON.parse(encodeSoloProgress(progress)) as Record<string, unknown>;
    for (const bad of [
      { ...first.state, moveCount: 58 },
      { ...first.state, turn: 1, lastPass: null },
      { ...final.state, result: { type: 'win', winner: 1, reason: 'score' } },
    ]) expect(() => decodeSoloProgress('reversi', JSON.stringify({ ...raw, state: JSON.stringify(bad) }))).toThrow();
  });

  it('浏览器存储访问和写入抛错时只报告不可用，不影响纯棋局', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readSoloProgress('connect-four')).toEqual({ kind: 'unavailable' });
    vi.restoreAllMocks();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(saveSoloProgress(fourProgress())).toBe(false);
    expect((fourProgress().state as ConnectFourState).moveCount).toBe(2);
  });

  it('v1 记录原样可读，锁内修订比较防两窗口并发与同局面 ABA 覆盖', async () => {
    useSerialLocks();
    const progress = fourProgress();
    expect(saveSoloProgress(progress)).toBe(true);
    const legacy = readSoloSnapshot('connect-four');
    expect(legacy.read).toEqual({ kind: 'valid', progress });
    const [first, stale] = await Promise.all([
      writeSoloProgress(progress, legacy.token), writeSoloProgress(progress, legacy.token),
    ]);
    expect(first.kind).toBe('saved');
    expect(stale).toMatchObject({ kind: 'conflict' });
    const current = readSoloSnapshot('connect-four');
    expect(current.read).toEqual({ kind: 'valid', progress });
    expect(current.token).not.toBe(legacy.token);
    const again = await writeSoloProgress(progress, current.token);
    expect(again.kind).toBe('saved');
    expect(readSoloSnapshot('connect-four').token).not.toBe(current.token);
    expect(await writeSoloProgress(progress, current.token)).toMatchObject({ kind: 'conflict' });
  });

  it('显式覆盖前若共享记录又变化会冲突；超大损坏记录只保留有界标识并可被明确替换', async () => {
    useSerialLocks();
    const progress = reversiProgress();
    window.localStorage.setItem(soloProgressKey('reversi'), 'x'.repeat(SOLO_PROGRESS_MAX_BYTES + 1));
    const invalid = readSoloSnapshot('reversi');
    expect(invalid.read).toEqual({ kind: 'invalid' });
    expect(invalid.token?.length).toBeLessThan(64);
    window.localStorage.setItem(soloProgressKey('reversi'), 'x'.repeat(100) + 'y' + 'x'.repeat(SOLO_PROGRESS_MAX_BYTES - 100));
    expect(readSoloSnapshot('reversi').token).not.toBe(invalid.token);
    expect(await writeSoloProgress(progress, invalid.token)).toMatchObject({ kind: 'conflict' });
    const currentInvalid = readSoloSnapshot('reversi');
    expect(currentInvalid.read).toEqual({ kind: 'invalid' });
    expect(await writeSoloProgress(progress, currentInvalid.token)).toMatchObject({ kind: 'saved' });
    expect(readSoloProgress('reversi')).toEqual({ kind: 'valid', progress });
    const seen = readSoloSnapshot('reversi');
    expect(await writeSoloProgress(progress, seen.token)).toMatchObject({ kind: 'saved' });
    expect(await writeSoloProgress(progress, seen.token)).toMatchObject({ kind: 'conflict' });
  });

  it('本标签草稿独立于两种游戏且有界校验；无锁时不碰共享存档', async () => {
    const progress = fourProgress();
    expect(writeSoloDraft({ progress, baseToken: null })).toBe(true);
    expect(readSoloDraft('connect-four')).toEqual({ progress, baseToken: null });
    expect(readSoloDraft('reversi')).toBeNull();
    expect(await writeSoloProgress(progress, null)).toEqual({ kind: 'unsupported' });
    expect(readSoloProgress('connect-four')).toEqual({ kind: 'empty' });
    window.sessionStorage.setItem(soloDraftKey('connect-four'), 'x'.repeat(SOLO_PROGRESS_MAX_BYTES * 2 + 300));
    expect(readSoloDraft('connect-four')).toBeNull();
    window.sessionStorage.setItem(soloDraftKey('connect-four'), '{bad');
    expect(readSoloDraft('connect-four')).toBeNull();
    clearSoloDraft('connect-four');
    expect(window.sessionStorage.getItem(soloDraftKey('connect-four'))).toBeNull();
  });
});
