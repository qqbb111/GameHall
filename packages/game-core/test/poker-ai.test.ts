import { describe, expect, it } from 'vitest';
import { applyTexasHoldemAction, choosePokerAction, createTexasHoldemState, fallbackPokerAction, observePokerTurn, texasHoldemDefinition, type PokerCard, type PokerLevel, type TexasHoldemState } from '../src';

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function observe(state: TexasHoldemState) {
  return observePokerTurn(texasHoldemDefinition.viewFor(state, state.turn!, 0))!;
}

describe('poker strategy', () => {
  it('is deterministic for fixed randomness and insensitive to hidden hands and deck order', () => {
    const state = createTexasHoldemState({ seats: [0, 2, 3], dealerSeat: 0, rng: seededRandom(13) });
    const projection = observe(state);
    const hidden = state.players.filter((player) => player.seat !== state.turn);
    [hidden[0]!.holeCards, hidden[1]!.holeCards] = [hidden[1]!.holeCards, hidden[0]!.holeCards];
    state.deck.reverse();
    expect(observe(state)).toEqual(projection);
    expect(choosePokerAction(observe(state), 'hard', seededRandom(15))).toEqual(choosePokerAction(projection, 'hard', seededRandom(15)));
    expect(projection).not.toHaveProperty('deck');
    expect(projection).not.toHaveProperty('players');
  });

  it('uses the actual affordable call, excludes ineligible side pots and divides ties', () => {
    const state = createTexasHoldemState({ seats: [0, 1, 2], dealerSeat: 0, rng: seededRandom(14) });
    state.players[0]!.stack = 5;
    const projection = observe(state);
    expect(projection.call).toBe(5);
    expect(fallbackPokerAction(projection)).toEqual({ type: 'fold' });
    const board: PokerCard[] = [10, 11, 12, 13, 14].map((rank) => ({ suit: 'S', id: rank - 2, rank }));
    const result = choosePokerAction({
      ...projection, board, hole: [{ suit: 'H', id: 13, rank: 2 }, { suit: 'D', id: 26, rank: 2 }],
      pot: 1200, pools: [{ weight: 30, eligible: [0, 1, 2] }, { weight: 1175, eligible: [1, 2] }],
    }, 'easy', seededRandom(12));
    expect(result.potOdds).toBeCloseTo(5 / 30);
    expect(result.equity).toBeCloseTo(1 / 3);
    expect(result.pots).toBe(1);
  });

  it('observes the same tier eligibility available at a real multiway all-in showdown', () => {
    let state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: seededRandom(321) });
    [state.players[0]!.stack, state.players[1]!.stack, state.players[2]!.stack, state.players[3]!.stack] = [100, 190, 3630, 50];
    for (const seat of [3, 0, 1] as const) {
      expect(state.turn).toBe(seat);
      const next = applyTexasHoldemAction(state, seat, { type: 'allIn' });
      if (!next.ok) throw new Error(next.error.message);
      state = next.state;
    }
    const action = observe(state);
    expect(action.seat).toBe(2);
    expect(action.call).toBe(180);
    expect(action.pools).toEqual([
      { weight: 200, eligible: [0, 1, 2, 3] }, { weight: 150, eligible: [0, 1, 2] }, { weight: 200, eligible: [1, 2] },
    ]);
    expect(action.options).toEqual(['fold', 'call']);
    const completed = applyTexasHoldemAction(state, action.seat, { type: 'call' });
    if (!completed.ok) throw new Error(completed.error.message);
    expect(completed.state.lastHandResult?.pots.map(({ amount, eligibleSeats }) => ({ weight: amount, eligible: eligibleSeats }))).toEqual(action.pools);
  });

  it('makes legal choices with different wager patterns over a fixed batch', () => {
    const levels: PokerLevel[] = ['easy', 'normal', 'hard'];
    const outcomes = levels.map((level) => Array.from({ length: 18 }, (_, index) => {
      const state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: seededRandom(120 + index * 1327) });
      const decision = choosePokerAction(observe(state), level, seededRandom(index + 761));
      expect(applyTexasHoldemAction(state, state.turn!, decision.action).ok).toBe(true);
      return decision.action;
    }));
    const wagerCounts = outcomes.map((actions) => actions.filter(({ type }) => type === 'raise').length);
    expect(wagerCounts[2]).toBeGreaterThan(wagerCounts[0]!);
    expect(outcomes[1]).not.toEqual(outcomes[0]);
    expect(outcomes[2]).not.toEqual(outcomes[1]);
  });
});
