import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applyTexasHoldemAction, createTexasHoldemState, texasHoldemDefinition } from '@gamehall/game-core';
import { pokerPresentationFrames } from './poker-presentation';
import { usePokerPresentation } from './usePokerPresentation';

afterEach(() => vi.useRealTimers());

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
  for (let tries = 0; tries < 18 && result.current.frame; tries += 1) {
    const frame = result.current.frame;
    framesSeen.push(frame.stage!);
    if (frame.stage !== 'showdown' && frame.stage !== 'payout') expect(frame.view.players[1]?.holeCards).toBeNull();
    act(() => { vi.advanceTimersByTime(frame.ms); });
  }
  expect(framesSeen).toEqual(['action', 'action', 'action', 'action', 'collect', 'collect', 'street', 'street', 'street', 'street', 'street', 'showdown', 'payout']);
  expect(result.current.locked).toBe(false);
  expect(pokerPresentationFrames(first, third)).toBeNull();
  rerender({ latest: third, available: false });
  rerender({ latest: third, available: true });
  expect(result.current.frame).toBeUndefined();
});
