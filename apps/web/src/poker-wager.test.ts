import { describe, expect, it } from 'vitest';
import { adjustWager, chipGesture, wagerAction, wagerLimits } from './poker-wager';
import { applyTexasHoldemAction, createTexasHoldemState, texasHoldemDefinition } from '@gamehall/game-core';

describe('筹码下注', () => {
  it('待投与目标有别，抬手动作按面额且始终限制在合法上下界', () => {
    const limits = wagerLimits({ availableActions: ['raise', 'allIn'], minimumWager: 40, maximumWager: 210, streetCommitted: 10 }, true);
    expect(limits.min - limits.committed).toBe(30);
    expect(chipGesture(-13, false)).toBe(1);
    expect(chipGesture(13, false)).toBe(-1);
    expect(chipGesture(0, true)).toBe(0);
    expect(chipGesture(0, false)).toBe(1);
    const picked = adjustWager(limits, 40, 25);
    expect(wagerAction(limits, String(picked))).toEqual({ type: 'raise', amount: 65 });
    expect(adjustWager(limits, picked, -100)).toBe(40);
    expect(adjustWager(limits, picked, 500)).toBe(210);
    for (const invalid of ['', '39', '211', '40.5', '1e2']) expect(wagerAction(limits, invalid)).toBeNull();
  });

  it('正式规则允许短筹码全下，通过确认才投入，失去回合即失效', () => {
    const state = createTexasHoldemState({ seats: [0, 1, 2], dealerSeat: 0, rng: () => .2 });
    state.players[0]!.stack = 5;
    const hero = texasHoldemDefinition.viewFor(state, 0, 0).players.find(player => player.seat === 0);
    const limits = wagerLimits(hero, true);
    expect(limits.kind).toBeUndefined();
    expect(limits.allowAllIn).toBe(true);
    expect(limits.min).toBe(5);
    expect(state.players[0]!.stack).toBe(5);
    const confirmation = wagerAction(limits, '5');
    expect(confirmation).toEqual({ type: 'allIn' });
    const next = applyTexasHoldemAction(state, 0, confirmation!);
    expect(next.ok && next.state.players[0]!.allIn).toBe(true);
    expect(wagerAction(wagerLimits(hero, false), '5')).toBeNull();
  });
});
