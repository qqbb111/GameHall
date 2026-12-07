import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTexasHoldemAction, type PokerSeat, type TexasHoldemAction, type TexasHoldemState } from '@gamehall/game-core';
import type { PokerWorkerRequest, PokerWorkerResponse } from './poker-worker';
import { PokerPracticePage } from './PokerPracticePage';
import { createPokerPractice, pokerPracticeKey, practiceBotLevel, readPokerPractice, savePokerPractice } from './poker-practice';

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function step(state: TexasHoldemState, seat: PokerSeat, action: TexasHoldemAction) {
  const result = applyTexasHoldemAction(state, seat, action, () => .4);
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

function eliminationFixture() {
  const start = createPokerPractice({ count: 2, difficulty: 'normal', advice: false }, () => .4);
  const beforeFold = step(step(start.state, 0, { type: 'allIn' }), 1, { type: 'call' });
  const settled = step(beforeFold, 2, { type: 'fold' });
  expect(settled.players[0]?.eliminated).toBe(true);
  return { config: start.config, beforeFold, settled };
}

function stubPokerWorker() {
  const requests: PokerWorkerRequest[] = [];
  let listener: ((event: MessageEvent<PokerWorkerResponse>) => void) | null = null;
  vi.stubGlobal('Worker', class {
    set onmessage(next: typeof listener) { listener = next; }
    postMessage(request: PokerWorkerRequest) { requests.push(request); }
    terminate() {}
  });
  return {
    requests,
    reply(id: number, action: TexasHoldemAction) {
      listener?.(new MessageEvent('message', {
        data: { id, decision: { action, equity: 0, potOdds: 0, samples: 1, reason: '', pots: 1 } } satisfies PokerWorkerResponse,
      }));
    },
  };
}

describe('poker practice', () => {
  it('keeps the practice save key, restores prior fixed blinds and backs up a tournament save before replacing it', () => {
    const enabled = createPokerPractice({ count: 1, difficulty: 'normal', advice: false }, () => .2);
    enabled.state.handNumber = 8;
    const previous = { ...enabled, state: { ...enabled.state } };
    delete previous.state.blindSchedule;
    localStorage.setItem(pokerPracticeKey, JSON.stringify(previous));
    const restored = readPokerPractice()!;
    expect(restored.state.blindSchedule).toBeUndefined();
    const settled = step(restored.state, restored.state.turn!, { type: 'fold' });
    const ninth = step(step(settled, 0, { type: 'readyNextHand' }), 1, { type: 'readyNextHand' });
    expect(ninth).toMatchObject({ handNumber: 9, minRaise: 20, pot: 30 });
    expect(ninth.blindSchedule).toBeUndefined();

    savePokerPractice(enabled);
    expect(readPokerPractice()?.state.blindSchedule).toBe('single-table-v1');
    savePokerPractice({ ...enabled, revision: 2 });
    localStorage.setItem(pokerPracticeKey, JSON.stringify({ ...enabled, state: { ...enabled.state, blindSchedule: 'invalid' } }));
    expect(readPokerPractice()).toEqual(enabled);
  });

  it('restores a full table with seven computers and keeps their private cards hidden', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
    const full = createPokerPractice({ count: 7, difficulty: 'mixed', advice: false }, () => .2);
    savePokerPractice(full);
    expect(readPokerPractice()).toEqual(full);
    expect(practiceBotLevel('mixed', 7)).toBe('easy');
    const { container } = render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    expect(container.querySelectorAll('.poker-seat')).toHaveLength(8);
    expect(screen.getAllByLabelText('对手手牌')).toHaveLength(7);
    expect(screen.getAllByAltText('盖牌')).toHaveLength(14);
  });
  it('restores board, chips, private deck and options after unmounting, and rejects an invalid save', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
    const start = createPokerPractice({ count: 2, difficulty: 'mixed', advice: false }, () => .2);
    expect([1, 2, 3].map((seat) => practiceBotLevel('mixed', seat as 1 | 2 | 3))).toEqual(['easy', 'normal', 'hard']);
    const action = applyTexasHoldemAction(start.state, 0, { type: 'call' });
    if (!action.ok) throw new Error(action.error.message);
    const saved = { ...start, state: action.state, revision: 2 };
    localStorage.setItem(pokerPracticeKey, JSON.stringify(saved));
    const first = render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '德州扑克' })).toBeInTheDocument();
    expect(first.container.querySelectorAll('.poker-seat')).toHaveLength(3);
    expect(screen.getByLabelText('你的手牌').querySelectorAll('.poker-card')).toHaveLength(2);
    expect(screen.getByLabelText('你的座位').querySelector('[aria-label="筹码 980"]')).toBeInTheDocument();
    const heroCards = () => within(screen.getByLabelText('你的手牌')).getAllByRole('img').map((card) => card.getAttribute('aria-label'));
    const prior = heroCards();
    expect(prior).toHaveLength(2);
    expect(prior.every(Boolean)).toBe(true);
    first.unmount();
    const reloaded = render(<PokerPracticePage recoveredRoom onExit={vi.fn()} />);
    expect(heroCards()).toEqual(prior);
    expect(readPokerPractice()).toEqual(saved);
    expect(screen.queryByText('行动建议')).toBeNull();
    const corrupted = { ...saved, state: { ...saved.state, deck: [saved.state.deck[0], ...saved.state.deck] } };
    expect(readPokerPractice({ getItem: () => JSON.stringify(corrupted) })).toBeNull();
    await act(async () => reloaded.unmount());
    savePokerPractice({ ...saved, config: { ...saved.config, advice: true } });
    const truncated = { ...saved, state: { ...saved.state, deck: saved.state.deck.slice(1) } };
    expect(readPokerPractice({ getItem: () => JSON.stringify(truncated) })).toBeNull();
    localStorage.setItem(pokerPracticeKey, JSON.stringify(truncated));
    expect(readPokerPractice()).toEqual(saved);
    savePokerPractice({ ...saved, config: { ...saved.config, advice: true } });
    localStorage.setItem(pokerPracticeKey, 'corrupt again');
    expect(readPokerPractice()).toEqual(saved);
  });

  it('prepares the computer automatically and waits for the human to request the next hand', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
    const start = createPokerPractice({ count: 1, difficulty: 'normal', advice: false }, () => .2);
    const fold = applyTexasHoldemAction(start.state, 0, { type: 'fold' });
    if (!fold.ok) throw new Error(fold.error.message);
    localStorage.setItem(pokerPracticeKey, JSON.stringify({ ...start, state: fold.state, revision: 2 }));
    render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    const ready = screen.getByRole('button', { name: '准备下一手' });
    expect(ready).toHaveAccessibleDescription('下一手确认 0/2');
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(ready).toHaveAccessibleDescription('下一手确认 1/2');
    expect(readPokerPractice()?.state.nextHandReadySeats).toEqual([1]);
    expect(readPokerPractice()?.state.handNumber).toBe(1);
    fireEvent.click(ready);
    expect(readPokerPractice()?.state.handNumber).toBe(2);
  });

  it('plays the elimination settlement before offering a new match or watching, without advancing the computers', async () => {
    vi.useFakeTimers();
    const worker = stubPokerWorker();
    const { config, beforeFold } = eliminationFixture();
    savePokerPractice({ version: 1, revision: 3, config, state: beforeFold });
    const { container } = render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    expect(worker.requests).toHaveLength(1);
    worker.reply(worker.requests[0]!.id, { type: 'fold' });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(readPokerPractice()?.revision).toBe(4);
    expect(container.querySelector('[data-presentation-stage]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '继续观战' })).toBeNull();
    for (let frame = 0; frame < 40 && container.querySelector('[data-presentation-stage]'); frame += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    }
    expect(within(screen.getByLabelText('德州扑克操作')).getByText('已出局')).toBeVisible();
    const actions = within(screen.getByRole('group', { name: '结算操作' }));
    expect(actions.getByRole('button', { name: '结算明细' })).toBeEnabled();
    expect(actions.getByRole('button', { name: '继续观战' })).toBeEnabled();
    expect(actions.getByRole('button', { name: '再开一局' })).toBeEnabled();
    expect(actions.getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: '准备下一手' })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(readPokerPractice()?.revision).toBe(4);
    expect(worker.requests).toHaveLength(1);
    fireEvent.click(actions.getByRole('button', { name: '再开一局' }));
    expect(readPokerPractice()?.state.players[0]?.eliminated).toBe(false);
    expect(screen.queryByRole('button', { name: '继续观战' })).toBeNull();
  });

  it('restores a watched match paused and ignores a late computer evaluation after pausing again', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
    const worker = stubPokerWorker();
    const { config, settled } = eliminationFixture();
    const next = step(step(settled, 1, { type: 'readyNextHand' }), 2, { type: 'readyNextHand' });
    savePokerPractice({ version: 1, revision: 6, config, state: next });
    render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(worker.requests).toHaveLength(0);
    expect(readPokerPractice()?.revision).toBe(6);
    expect(screen.queryByRole('group', { name: '结算操作' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '继续观战' }));
    expect(worker.requests).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '暂停观战' }));
    worker.reply(worker.requests[0]!.id, { type: 'fold' });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(readPokerPractice()?.revision).toBe(6);
    fireEvent.click(screen.getByRole('button', { name: '继续观战' }));
    expect(worker.requests).toHaveLength(2);
    worker.reply(worker.requests[1]!.id, { type: 'fold' });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(readPokerPractice()?.revision).toBe(7);
  });

  it('offers settlement details and a new game when practice finishes', () => {
    const start = createPokerPractice({ count: 1, difficulty: 'normal', advice: false }, () => .4);
    const settled = step(step(start.state, 0, { type: 'allIn' }), 1, { type: 'call' });
    expect(settled.phase).toBe('finished');
    savePokerPractice({ ...start, revision: 3, state: settled });
    render(<PokerPracticePage recoveredRoom={false} onExit={vi.fn()} />);
    const actions = within(screen.getByRole('group', { name: '结算操作' }));
    expect(actions.getByRole('button', { name: '结算明细' })).toBeEnabled();
    expect(actions.getByRole('button', { name: '再开一局' })).toBeEnabled();
    expect(actions.getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /准备下一手|继续观战|暂停观战/ })).toBeNull();
  });

  it('recovers the previous hand if the settlement in the primary save is malformed', () => {
    const start = createPokerPractice({ count: 1, difficulty: 'normal', advice: false }, () => .2);
    const fold = applyTexasHoldemAction(start.state, 0, { type: 'fold' });
    if (!fold.ok) throw new Error(fold.error.message);
    const complete = { ...start, state: fold.state, revision: 2 };
    savePokerPractice(start);
    savePokerPractice(complete);
    expect(readPokerPractice()).toEqual(complete);
    localStorage.setItem(pokerPracticeKey, JSON.stringify({ ...complete, state: { ...fold.state, lastHandResult: {} } }));
    expect(readPokerPractice()).toEqual(start);
  });
});
