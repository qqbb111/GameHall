import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  applyTexasHoldemAction,
  buildTexasHoldemPots,
  createTexasHoldemState,
  evaluatePokerHand,
  observePokerTurn,
  splitPokerPot,
  startNextTexasHoldemHand,
  TEXAS_HOLDEM_SEATS,
  texasHoldemBlinds,
  texasHoldemDefinition,
  type PokerCard,
  type PokerPlayer,
  type PokerSeat,
  type TexasHoldemState,
} from '../src';

const card = (id: number, suit: PokerCard['suit'], rank: number): PokerCard => ({ id, suit, rank });

function step(state: TexasHoldemState, seat: PokerSeat, action: Parameters<typeof applyTexasHoldemAction>[2]): TexasHoldemState {
  const result = applyTexasHoldemAction(state, seat, action);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.state;
}

function checkAroundToShowdown(): TexasHoldemState {
  let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
  state = step(state, 0, { type: 'call' });
  state = step(state, 1, { type: 'check' });
  for (let street = 0; street < 3; street += 1) {
    state = step(state, state.turn!, { type: 'check' });
    state = step(state, state.turn!, { type: 'check' });
  }
  return state;
}

describe('Texas Hold’em rules', () => {
  it('starts at 10 / 20, raises on hand nine, and carries the new big blind through every street and AI wager hint', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
    expect(state.blindSchedule).toBe('single-table-v1');
    for (let hand = 1; hand <= 8; hand += 1) {
      expect(state).toMatchObject({ handNumber: hand, currentBet: 20, minRaise: 20 });
      expect(texasHoldemBlinds(state)).toEqual({ small: 10, big: 20, nextIncreaseHand: 9 });
      state = step(state, state.turn!, { type: 'fold' });
      state = step(state, 0, { type: 'readyNextHand' });
      expect(state.handNumber).toBe(hand);
      state = step(state, 1, { type: 'readyNextHand' });
    }
    expect(state).toMatchObject({ handNumber: 9, currentBet: 30, minRaise: 30, pot: 45 });
    expect(texasHoldemBlinds(state)).toEqual({ small: 15, big: 30, nextIncreaseHand: 17 });
    const actor = state.turn!;
    expect(observePokerTurn(texasHoldemDefinition.viewFor(state, actor, 0))).toMatchObject({ call: 15, min: 60 });
    expect(applyTexasHoldemAction(state, actor, { type: 'raise', amount: 50 })).toMatchObject({ ok: false, error: { code: 'MIN_RAISE' } });
    state = step(state, actor, { type: 'call' });
    state = step(state, state.turn!, { type: 'check' });
    for (const street of ['flop', 'turn', 'river']) {
      expect(state).toMatchObject({ phase: street, handNumber: 9, currentBet: 0, minRaise: 30 });
      expect(observePokerTurn(texasHoldemDefinition.viewFor(state, state.turn!, 0))).toMatchObject({ call: 0, min: 30 });
      expect(applyTexasHoldemAction(state, state.turn!, { type: 'bet', amount: 29 })).toMatchObject({ ok: false, error: { code: 'MIN_RAISE' } });
      state = step(state, state.turn!, { type: 'check' });
      state = step(state, state.turn!, { type: 'check' });
    }
    expect(state.lastHandResult?.handNumber).toBe(9);
    expect(state.players.reduce((chips, player) => chips + player.stack, 0)).toBe(2_000);
  });

  it('uses the published blind schedule, caps the final level and never posts more chips than a player has', () => {
    const schedule = [
      [10, 20], [15, 30], [25, 50], [40, 80], [60, 120], [100, 200], [150, 300],
      [250, 500], [400, 800], [600, 1_200], [1_000, 2_000], [2_000, 4_000], [4_000, 8_000],
    ];
    for (const [index, [small, big]] of schedule.entries()) {
      for (const handNumber of [index * 8 + 1, index * 8 + 8]) {
        expect(texasHoldemBlinds({ blindSchedule: 'single-table-v1', handNumber })).toEqual({
          small, big, nextIncreaseHand: index < schedule.length - 1 ? (index + 1) * 8 + 1 : null,
        });
      }
    }
    expect(texasHoldemBlinds({ blindSchedule: 'single-table-v1', handNumber: 4_000 }))
      .toEqual({ small: 4_000, big: 8_000, nextIncreaseHand: null });
    const state = createTexasHoldemState({ seats: [...TEXAS_HOLDEM_SEATS], dealerSeat: 0, rng: () => .2 });
    state.phase = 'hand-complete';
    state.handNumber = 96;
    state.players = state.players.map((player) => ({
      ...player, eliminated: player.seat > 1, stack: player.seat === 0 ? 3_999 : player.seat === 1 ? 4_001 : 0,
    }));
    const finalLevel = startNextTexasHoldemHand(state, () => .2);
    expect(finalLevel).toMatchObject({ handNumber: 97, turn: null, pot: 7_998 });
    expect(finalLevel.players.map(({ totalCommitted }) => totalCommitted)).toEqual([3_999, 3_999, 0, 0, 0, 0, 0, 0]);
    expect(finalLevel.communityCards).toHaveLength(5);
    expect(finalLevel.players.reduce((chips, player) => chips + player.stack, 0)).toBe(8_000);
  });

  it.each([5, 19])('uses the new nominal blind while two players can act and matches only the short blind of %i after a fold', (shortBlind) => {
    const state = createTexasHoldemState({ seats: [0, 1, 2], dealerSeat: 0, rng: () => .2 });
    state.phase = 'hand-complete';
    state.handNumber = 8;
    [state.players[0]!.stack, state.players[1]!.stack, state.players[2]!.stack] = [shortBlind, 1_500, 1_500 - shortBlind];
    const newHand = startNextTexasHoldemHand(state, () => .2);
    expect(newHand).toMatchObject({ handNumber: 9, turn: 1, smallBlindSeat: 2, bigBlindSeat: 0, currentBet: 30 });
    expect(observePokerTurn(texasHoldemDefinition.viewFor(newHand, 1, 0))).toMatchObject({ call: 30, min: 60 });
    let runout = step(newHand, 1, { type: 'fold' });
    if (shortBlind > 15) {
      expect(runout).toMatchObject({ turn: 2, currentBet: shortBlind });
      expect(texasHoldemDefinition.viewFor(runout, 2, 0).players[2]).toMatchObject({ toCall: 4, availableActions: ['fold', 'call'] });
      expect(applyTexasHoldemAction(runout, 2, { type: 'allIn' })).toMatchObject({ ok: false, error: { code: 'NO_OPPONENT_CAN_CALL' } });
      runout = step(runout, 2, { type: 'call' });
      expect(runout.actionHistory.at(-1)?.added).toBe(4);
    }
    expect(runout).toMatchObject({ turn: null, pot: shortBlind * 2 });
    expect(runout.communityCards).toHaveLength(5);
    expect(runout.players.reduce((chips, player) => chips + player.stack, 0)).toBe(3_000);
  });

  it('allows a lone small blind to go all-in short of the amount actually posted by the big blind', () => {
    const state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: () => .2 });
    state.phase = 'hand-complete';
    state.handNumber = 8;
    [state.players[0]!.stack, state.players[1]!.stack, state.players[2]!.stack, state.players[3]!.stack] = [1_500, 2_455, 20, 25];
    const next = startNextTexasHoldemHand(state, () => .2);
    const lastActor = step(step(next, 0, { type: 'fold' }), 1, { type: 'fold' });
    expect(texasHoldemDefinition.viewFor(lastActor, 2, 0).players[2])
      .toMatchObject({ toCall: 10, availableActions: ['fold', 'allIn'] });
    expect(applyTexasHoldemAction(lastActor, 2, { type: 'call' })).toMatchObject({ ok: false, error: { code: 'INSUFFICIENT_STACK' } });
    const runout = step(lastActor, 2, { type: 'allIn' });
    expect(runout).toMatchObject({ turn: null, pot: 40 });
    expect(runout.actionHistory.at(-1)?.added).toBe(5);
    expect(runout.players.reduce((chips, player) => chips + player.stack, 0)).toBe(4_000);
  });

  it('retains fixed blinds for an unmarked legacy save through restore and its next hand', () => {
    const current = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
    const unmarked = { ...current, handNumber: 96 };
    delete unmarked.blindSchedule;
    const restored = texasHoldemDefinition.deserialize(JSON.stringify(unmarked));
    expect(restored).not.toHaveProperty('blindSchedule');
    expect(texasHoldemBlinds(restored)).toEqual({ small: 10, big: 20, nextIncreaseHand: null });
    const settled = step(restored, restored.turn!, { type: 'fold' });
    const next = step(step(settled, 0, { type: 'readyNextHand' }), 1, { type: 'readyNextHand' });
    expect(next).toMatchObject({ handNumber: 97, pot: 30, minRaise: 20, currentBet: 20 });
    expect(texasHoldemDefinition.deserialize(texasHoldemDefinition.serialize(next))).not.toHaveProperty('blindSchedule');
    expect(texasHoldemDefinition.viewFor(next, 1, 0)).not.toHaveProperty('blindSchedule');
  });

  it('rejects unknown blind schedules and marked states without a valid hand number', () => {
    const state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .2 });
    expect(texasHoldemDefinition.deserialize(texasHoldemDefinition.serialize(state))).toEqual(state);
    for (const blindSchedule of ['single-table-v2', null, 1]) {
      expect(() => texasHoldemDefinition.deserialize(JSON.stringify({ ...state, blindSchedule }))).toThrow('unsupported poker blind schedule');
    }
    for (const handNumber of [undefined, 0, 8.5, '9']) {
      expect(() => texasHoldemDefinition.deserialize(JSON.stringify({ ...state, handNumber }))).toThrow('invalid hand number for poker blind schedule');
    }
  });

  it('deals and settles an eight-seat hand across wraparound with private views and conserved chips', () => {
    let state = createTexasHoldemState({ seats: [...TEXAS_HOLDEM_SEATS], dealerSeat: 6, rng: () => .215 });
    expect([state.smallBlindSeat, state.bigBlindSeat, state.turn]).toEqual([7, 0, 1]);
    const view = texasHoldemDefinition.viewFor(state, 7, 0);
    expect(view.players.filter(({ holeCards }) => holeCards !== null).map(({ seat }) => seat)).toEqual([7]);
    const turns: PokerSeat[] = [];
    while (state.turn !== null && turns.length < 40) {
      const player = state.players.find(({ seat }) => seat === state.turn)!;
      turns.push(player.seat);
      state = step(state, player.seat, { type: player.streetCommitted < state.currentBet ? 'call' : 'check' });
    }
    expect(turns.slice(0, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 0]);
    expect(turns).toHaveLength(32);
    expect(state.lastHandResult?.hands).toHaveLength(8);
    expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(8_000);
    expect(texasHoldemDefinition.deserialize(texasHoldemDefinition.serialize(state))).toEqual(state);
    expect(splitPokerPot({ amount: 17, eligibleSeats: [0, 6, 7], winners: [6, 0, 7] }, 6))
      .toEqual([{ seat: 7, amount: 6 }, { seat: 0, amount: 6 }, { seat: 6, amount: 5 }]);
  });

  it('returns an unmatched shove separately before awarding a fold win', () => {
    const original = createTexasHoldemState({ seats: [0, 7], dealerSeat: 0, rng: () => .2 });
    const wager = step(original, 0, { type: 'allIn' });
    const state = step(wager, 7, { type: 'fold' });
    expect(wager.actionHistory.at(-1)?.added).toBe(990);
    expect(state.players.map(({ totalCommitted }) => totalCommitted)).toEqual([20, 20]);
    expect(state.lastHandResult?.payouts).toEqual([{ seat: 0, amount: 40 }]);
    expect(state.players.map(({ stack }) => stack)).toEqual([1_020, 980]);
  });
  it('creates a unique deck, deals private cards, and sets heads-up blinds/order', () => {
    const state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.25 });
    const ids = [...state.players.flatMap((player) => player.holeCards), ...state.deck].map((item) => item.id);
    expect(new Set(ids).size).toBe(52);
    expect(state.smallBlindSeat).toBe(0);
    expect(state.bigBlindSeat).toBe(1);
    expect(state.turn).toBe(0);
    expect(state.pot).toBe(30);
    expect(state.players.map((player) => player.stack)).toEqual([990, 980]);
  });

  it('advances through all streets and evaluates the showdown', () => {
    const state = checkAroundToShowdown();
    expect(state.phase).toBe('hand-complete');
    expect(state.communityCards).toHaveLength(5);
    expect(state.result).toBeNull();
    expect(state.lastHandResult?.reason).toBe('showdown');
    expect(state.lastHandResult?.hands.every((hand) => hand.value.bestFive.length === 5)).toBe(true);
  });

  it('enforces check/call, minimum raises, and accepts a short all-in', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    expect(applyTexasHoldemAction(state, 0, { type: 'check' })).toMatchObject({ ok: false, error: { code: 'CHECK_NOT_ALLOWED' } });
    expect(applyTexasHoldemAction(state, 0, { type: 'raise', amount: 30 })).toMatchObject({ ok: false, error: { code: 'MIN_RAISE' } });
    state = step(state, 0, { type: 'call' });
    state.players[1]!.stack = 5;
    expect(applyTexasHoldemAction(state, 1, { type: 'raise', amount: 24 })).toMatchObject({ ok: false, error: { code: 'MIN_RAISE' } });
    state = step(state, 1, { type: 'allIn' });
    expect(state.players[1]!.allIn).toBe(true);
    const view = texasHoldemDefinition.viewFor(state, 0, 0);
    expect(view.players[0]!.availableActions).toContain('call');
    expect(view.players[0]!.availableActions).not.toContain('raise');
    expect(view.players[0]!.availableActions).not.toContain('allIn');
    expect(applyTexasHoldemAction(state, 0, { type: 'raise', amount: 45 })).toMatchObject({ ok: false, error: { code: 'RAISE_NOT_REOPENED' } });
  });

  it('fold awards the committed pot without revealing folded hands', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'fold' });
    expect(state.phase).toBe('hand-complete');
    expect(state.result).toBeNull();
    expect(state.lastHandResult).toMatchObject({ reason: 'fold', winners: [1] });
    const view = texasHoldemDefinition.viewFor(state, 1, 0);
    expect(view.players.find((player) => player.seat === 0)?.holeCards).toBeNull();
    expect(view.players.find((player) => player.seat === 1)?.holeCards).toHaveLength(2);
  });

  it('ends only the hand when an opponent folds against an all-in', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'allIn' });
    state = step(state, 1, { type: 'fold' });
    expect(state.phase).toBe('hand-complete');
    expect(state.result).toBeNull();
    expect(state.lastHandResult).toMatchObject({ reason: 'fold', winners: [0] });
    expect(state.players.map((player) => player.stack)).toEqual([1_020, 980]);
  });

  it('keeps opponents private during play and reveals active hands at showdown', () => {
    const state = checkAroundToShowdown();
    const viewer = texasHoldemDefinition.viewFor(state, 0, 0);
    expect(viewer.players.find((player) => player.seat === 0)?.holeCards).toHaveLength(2);
    expect(viewer.players.find((player) => player.seat === 1)?.holeCards).toHaveLength(2);
    expect('deck' in viewer).toBe(false);
  });

  it('builds main and side pots and splits ties deterministically', () => {
    const player = (seat: 0 | 1 | 2 | 3, totalCommitted: number, folded = false): PokerPlayer => ({
      seat, stack: 0, holeCards: [card(seat * 2, 'S', 2), card(seat * 2 + 1, 'H', 3)], folded, allIn: true, eliminated: false, totalCommitted, streetCommitted: totalCommitted, actedThisRound: true,
    });
    expect(buildTexasHoldemPots([player(0, 100), player(1, 100), player(2, 60), player(3, 100, true)])).toEqual([
      { amount: 240, eligibleSeats: [0, 1, 2] },
      { amount: 120, eligibleSeats: [0, 1] },
    ]);
    const deadMoney = buildTexasHoldemPots([player(0, 100, true), player(1, 50)]);
    expect(deadMoney).toEqual([{ amount: 150, eligibleSeats: [1] }]);
    expect(deadMoney.reduce((sum, pot) => sum + pot.amount, 0)).toBe(150);
  });

  it('recognizes ace-low straights and preserves state on serialization', () => {
    const cards = [card(0, 'S', 14), card(1, 'H', 2), card(2, 'D', 3), card(3, 'C', 4), card(4, 'S', 5), card(5, 'H', 9), card(6, 'D', 13)];
    expect(evaluatePokerHand(cards).category).toBe('straight');
    const state = createTexasHoldemState({ seats: [0, 1], rng: () => 0.2 });
    expect(texasHoldemDefinition.deserialize(texasHoldemDefinition.serialize(state))).toEqual(state);
  });

  it('keeps stacks across hands and starts only after every live player confirms', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'fold' });
    expect(state.players.map((player) => player.stack)).toEqual([990, 1_010]);
    state = step(state, 0, { type: 'readyNextHand' });
    expect(state.phase).toBe('hand-complete');
    expect(state.nextHandReadySeats).toEqual([0]);
    expect(applyTexasHoldemAction(state, 0, { type: 'readyNextHand' })).toMatchObject({ ok: false, error: { code: 'ALREADY_READY' } });
    const started = applyTexasHoldemAction(state, 1, { type: 'readyNextHand' }, () => 0.3);
    if (!started.ok) throw new Error(started.error.message);
    state = started.state;
    expect(state.phase).toBe('preflop');
    expect(state.handNumber).toBe(2);
    expect(state.dealerSeat).toBe(1);
    expect(state.players.map((player) => player.stack)).toEqual([970, 1_000]);
    expect(state.players.every((player) => player.holeCards.length === 2)).toBe(true);
  });

  it('ends the match only when one player still has chips', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    const loser = state.players[0]!;
    loser.stack = 0;
    loser.streetCommitted = 1_000;
    loser.totalCommitted = 1_000;
    state = step(state, 0, { type: 'fold' });
    expect(state.phase).toBe('finished');
    expect(state.players[0]!.eliminated).toBe(true);
    expect(state.result).toEqual({
      type: 'completed', winner: 1, handsPlayed: 1,
      finalStacks: [{ seat: 0, amount: 0 }, { seat: 1, amount: 2_000 }],
    });
  });

  it('skips eliminated seats when rotating dealer and posting blinds', () => {
    let state = createTexasHoldemState({ seats: [0, 1, 2], dealerSeat: 0, rng: () => 0.1 });
    state.players[1]!.eliminated = true;
    state.players[1]!.stack = 0;
    state.phase = 'hand-complete';
    state.lastHandResult = { handNumber: 1, reason: 'fold', winners: [0], payouts: [], pots: [], hands: [] };
    state = step(state, 0, { type: 'readyNextHand' });
    const started = applyTexasHoldemAction(state, 2, { type: 'readyNextHand' }, () => 0.4);
    if (!started.ok) throw new Error(started.error.message);
    expect(started.state.dealerSeat).toBe(2);
    expect(started.state.smallBlindSeat).toBe(2);
    expect(started.state.bigBlindSeat).toBe(0);
    expect(started.state.players[1]!.holeCards).toEqual([]);
  });

  it('runs all five board cards and settles when a short blind is automatically all-in', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'fold' });
    state.players[0]!.stack = 5;
    state.players[1]!.stack = 1_995;
    state = step(state, 0, { type: 'readyNextHand' });
    const started = applyTexasHoldemAction(state, 1, { type: 'readyNextHand' }, () => 0.4);
    if (!started.ok) throw new Error(started.error.message);
    expect(['hand-complete', 'finished']).toContain(started.state.phase);
    expect(started.state.communityCards).toHaveLength(5);
    expect(started.state.lastHandResult?.reason).toBe('showdown');
    expect(started.state.turn).toBeNull();
  });

  it('lets the small blind respond to a larger short big blind before running out the board', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'fold' });
    state.players[0]!.stack = 15;
    state.players[1]!.stack = 1_985;
    state = step(state, 0, { type: 'readyNextHand' });
    state = step(state, 1, { type: 'readyNextHand' });
    expect(state.turn).toBe(1);
    expect(texasHoldemDefinition.viewFor(state, 1, 0).players[1]!.toCall).toBe(5);
    expect(texasHoldemDefinition.viewFor(state, 1, 0).players[1]!.availableActions).toEqual(['fold', 'call']);
    expect(applyTexasHoldemAction(state, 1, { type: 'allIn' })).toMatchObject({ ok: false, error: { code: 'NO_OPPONENT_CAN_CALL' } });
    expect(step(state, 1, { type: 'fold' }).lastHandResult?.reason).toBe('fold');
    expect(step(state, 1, { type: 'call' }).communityCards).toHaveLength(5);
  });

  it('projects ordered wager events and starts the new hand without old action labels', () => {
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.1 });
    state = step(state, 0, { type: 'raise', amount: 60 });
    state = step(state, 1, { type: 'fold' });
    expect(texasHoldemDefinition.viewFor(state, 0, 0).actionHistory).toEqual([
      { sequence: 1, handNumber: 1, street: 'preflop', actor: 0, action: { type: 'raise', amount: 60 }, added: 50 },
      { sequence: 2, handNumber: 1, street: 'preflop', actor: 1, action: { type: 'fold' }, added: 0 },
    ]);
    state = step(step(state, 0, { type: 'readyNextHand' }), 1, { type: 'readyNextHand' });
    expect(state.actionSequence).toBe(4);
    expect(state.actionHistory).toEqual([{ sequence: 4, handNumber: 1, street: 'hand-complete', actor: 1, action: { type: 'readyNextHand' }, added: 0 }]);
  });

  it('bounds the public event history over a long hand without reusing sequences', () => {
    let state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: () => 0.1 });
    for (let betting = 0; betting < 27; betting += 1) {
      const actor = state.turn!;
      const view = texasHoldemDefinition.viewFor(state, actor, 0);
      const amount = view.players.find((player) => player.seat === actor)!.minimumWager!;
      state = step(state, actor, { type: 'raise', amount });
    }
    for (const viewer of [0, 1, 2, 3] as const) {
      const view = texasHoldemDefinition.viewFor(state, viewer, 0);
      expect(view.actionHistory.map(({ sequence }) => sequence)).toEqual(Array.from({ length: 24 }, (_, index) => index + 4));
      expect(view.players.filter(({ seat }) => seat !== viewer).every(({ holeCards }) => holeCards === null)).toBe(true);
    }
    for (let i = 0; i < 3; i += 1) state = step(state, state.turn!, { type: 'fold' });
    for (const seat of [0, 1, 2, 3] as const) state = step(state, seat, { type: 'readyNextHand' });
    expect(state.handNumber).toBe(2);
    expect(state.actionSequence).toBe(34);
    expect(state.actionHistory.map(({ sequence }) => sequence)).toEqual([34]);
  });

  it('continues a frozen v2 hand with its original private deck and a fresh event sequence', () => {
    // Generated using the state serializer in e68f3a4.
    const raw = readFileSync(new URL('./fixtures/texas-holdem-v2.json', import.meta.url), 'utf8');
    const state = texasHoldemDefinition.deserialize(raw);
    expect(state).toMatchObject({ handNumber: 1, phase: 'flop', turn: 0, actionSequence: 0, actionHistory: [] });
    const turn = step(step(state, 0, { type: 'check' }), 3, { type: 'check' });
    expect(turn.communityCards).toEqual([...state.communityCards, state.deck.at(-2)]);
    expect(turn.actionHistory.map(({ sequence }) => sequence)).toEqual([1, 2]);
    expect(texasHoldemDefinition.viewFor(turn, 3, 0).players[0]!.holeCards).toBeNull();
  });

  it('normalizes version-one snapshots without exposing folded cards', () => {
    const current = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const legacy = JSON.parse(JSON.stringify(current)) as Record<string, unknown>;
    delete legacy.handNumber;
    delete legacy.blindSchedule;
    delete legacy.nextHandReadySeats;
    delete legacy.lastHandResult;
    for (const player of legacy.players as Array<Record<string, unknown>>) delete player.eliminated;
    const restored = texasHoldemDefinition.deserialize(JSON.stringify(legacy));
    expect(restored.handNumber).toBe(1);
    expect(restored.nextHandReadySeats).toEqual([]);
    expect(restored.players.every((player) => !player.eliminated)).toBe(true);
  });
});
