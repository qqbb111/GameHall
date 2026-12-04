import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTexasHoldemAction } from '@gamehall/game-core';
import { PokerPracticePage } from './PokerPracticePage';
import { createPokerPractice, pokerPracticeKey, practiceBotLevel, readPokerPractice, savePokerPractice } from './poker-practice';

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('poker practice', () => {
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
    const heroCards = () => Array.from(screen.getByLabelText('你的手牌').querySelectorAll('img'), (card) => card.alt);
    const prior = heroCards();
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
