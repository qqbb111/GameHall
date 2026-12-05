import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applyTexasHoldemAction, createTexasHoldemState, texasHoldemDefinition, type PokerSeat, type TexasHoldemAction, type TexasHoldemState } from '@gamehall/game-core';
import { TexasHoldemGame } from './TexasHoldemGame';
import { pokerPortraitQuery, pokerPresentationFrames, pokerShortLandscapeQuery } from './poker-presentation';
import { usePokerPresentation } from './usePokerPresentation';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function step(state: TexasHoldemState, seat: PokerSeat, action: TexasHoldemAction) {
  const result = applyTexasHoldemAction(state, seat, action, () => .2);
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

it('reconstructs the raised blind posts and separate refund when the ninth hand runs out from its initial deal', () => {
  const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
  const settled = step({ ...initial, handNumber: 8 }, 0, { type: 'fold' });
  [settled.players[0]!.stack, settled.players[1]!.stack] = [5, 1_995];
  const stillEighth = step(settled, 0, { type: 'readyNextHand' });
  const ninth = step(stillEighth, 1, { type: 'readyNextHand' });
  expect(ninth).toMatchObject({ handNumber: 9, pot: 10 });
  const frames = pokerPresentationFrames({ view: texasHoldemDefinition.viewFor(stillEighth, 1, 0), version: 8 },
    { view: texasHoldemDefinition.viewFor(ninth, 1, 0), version: 9 })!;
  expect(frames[0]).toMatchObject({
    stage: 'deal',
    view: { handNumber: 9, pot: 20, players: [{ stack: 0, streetCommitted: 5 }, { stack: 1_980, streetCommitted: 15 }] },
  });
  expect(frames.find((frame) => frame.stage === 'collect' && frame.transfers)?.transfers).toEqual(expect.arrayContaining([
    expect.objectContaining({ seat: 1, refund: 'wager', amount: 10 }),
  ]));
  expect(frames.find((frame) => frame.stage === 'collect' && frame.details?.refunds)?.details?.refunds)
    .toMatchObject({ 1: { from: 1_980, to: 1_990 } });
});

it('shows the current blinds and only a reachable next increase in the shared table header', () => {
  const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
  const seventh = step({ ...initial, handNumber: 7 }, 0, { type: 'fold' });
  const eighth = step(step(seventh, 0, { type: 'readyNextHand' }), 1, { type: 'readyNextHand' });
  const eighthSettled = step(eighth, eighth.turn!, { type: 'fold' });
  const ninth = step(step(eighthSettled, 0, { type: 'readyNextHand' }), 1, { type: 'readyNextHand' });
  const table = (state: TexasHoldemState) => <TexasHoldemGame state={texasHoldemDefinition.viewFor(state, 0, 0)} mySeat={0} active onAction={vi.fn()} />;
  const rendered = render(table(seventh));
  expect(screen.getByText('10 / 20')).toBeInTheDocument();
  expect(screen.getByText('1 手后升盲')).toBeInTheDocument();
  rendered.rerender(table(eighth));
  expect(screen.getByText('10 / 20')).toBeInTheDocument();
  expect(screen.getByText('下手升盲')).toBeInTheDocument();
  rendered.rerender(table(ninth));
  expect(screen.getByText('15 / 30')).toBeInTheDocument();
  expect(screen.getByText('8 手后升盲')).toBeInTheDocument();
  const legacy = { ...ninth };
  delete legacy.blindSchedule;
  rendered.rerender(table(legacy));
  expect(screen.getByText('10 / 20')).toBeInTheDocument();
  expect(screen.queryByText(/升盲/)).toBeNull();
  rendered.rerender(table({ ...ninth, phase: 'finished', result: { type: 'aborted', reason: 'leave' } }));
  expect(screen.getByText('15 / 30')).toBeInTheDocument();
  expect(screen.queryByText(/升盲/)).toBeNull();
  rendered.rerender(table({ ...ninth, handNumber: 97 }));
  expect(screen.getByText('4000 / 8000')).toBeInTheDocument();
  expect(screen.queryByText(/升盲/)).toBeNull();
});

it('retains the current animation as ordered snapshots arrive and clears at a missing event or reconnect', () => {
  vi.useFakeTimers();
  const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
  const snapshot = (state: typeof initial, version: number) => ({ view: texasHoldemDefinition.viewFor(state, 0, 0), version });
  const shove = applyTexasHoldemAction(initial, 0, { type: 'allIn' });
  if (!shove.ok) throw new Error(shove.error.message);
  const runout = applyTexasHoldemAction(shove.state, 1, { type: 'allIn' });
  if (!runout.ok) throw new Error(runout.error.message);
  const first = snapshot(initial, 3);
  const second = snapshot(shove.state, 4);
  const third = snapshot(runout.state, 5);
  const { result, rerender } = renderHook(({ latest, available }) => usePokerPresentation(latest, [first, second, third], 'room', available, false),
    { initialProps: { latest: first, available: true } });
  rerender({ latest: second, available: true });
  const inProgress = result.current.frame!;
  expect(inProgress).toMatchObject({ stage: 'action', transfers: [{ seat: 0, amount: 990 }] });
  rerender({ latest: third, available: true });
  expect(result.current.frame).toBe(inProgress);
  const framesSeen: string[] = [];
  for (let tries = 0; tries < 30 && result.current.frame; tries += 1) {
    const frame = result.current.frame;
    framesSeen.push(frame.stage!);
    if (frame.stage !== 'showdown' && frame.stage !== 'payout') expect(frame.view.players[1]?.holeCards).toBeNull();
    act(() => { vi.advanceTimersByTime(frame.ms); });
  }
  expect(framesSeen).toEqual(['action', 'action', 'action', 'action', 'collect', 'collect', 'street', 'street', 'street', 'street', 'street',
    'showdown', 'showdown', 'payout', 'payout', 'payout', 'payout', 'payout']);
  expect(result.current.locked).toBe(false);
  expect(pokerPresentationFrames(first, third)).toBeNull();
  rerender({ latest: third, available: false });
  rerender({ latest: third, available: true });
  expect(result.current.frame).toBeUndefined();
});

it('clears queued mobile motion on rotation and resumes from the latest confirmed snapshot', () => {
  vi.useFakeTimers();
  let portrait = true;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query === pokerPortraitQuery ? portrait : query === pokerShortLandscapeQuery && !portrait; },
    addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
  }));
  const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
  const wager = applyTexasHoldemAction(initial, 0, { type: 'allIn' });
  if (!wager.ok) throw new Error(wager.error.message);
  const call = applyTexasHoldemAction(wager.state, 1, { type: 'call' });
  if (!call.ok) throw new Error(call.error.message);
  const snapshot = (state: typeof initial, version: number) => ({ view: texasHoldemDefinition.viewFor(state, 0, 0), version });
  const first = snapshot(initial, 6);
  const second = snapshot(wager.state, 7);
  const third = snapshot(call.state, 8);
  const { result, rerender } = renderHook(({ latest }) => usePokerPresentation(latest, [], 'room', true, false), {
    initialProps: { latest: first },
  });
  rerender({ latest: second });
  expect(result.current.frame).toMatchObject({ ms: 420, details: { collected: 0 } });
  act(() => {
    portrait = false;
    listeners.forEach((listener) => listener());
  });
  expect(result.current.locked).toBe(false);
  expect(result.current.stable?.id).toBe('7');
  act(() => vi.advanceTimersByTime(3_000));
  expect(result.current.frame).toBeUndefined();
  rerender({ latest: third });
  expect(result.current.frame).toMatchObject({ version: 8, transfers: [{ seat: 1, amount: 980 }] });
  act(() => {
    portrait = true;
    listeners.forEach((listener) => listener());
  });
  expect(result.current.frame).toBeUndefined();
  expect(result.current.stable?.id).toBe('8');
});
