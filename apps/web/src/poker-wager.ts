import type { PokerActionType, TexasHoldemAction } from '@gamehall/game-core';

type WagerView = {
  availableActions: readonly PokerActionType[];
  minimumWager: number | null;
  maximumWager: number | null;
  streetCommitted: number;
};

export function wagerLimits(player: WagerView | undefined, canAct: boolean) {
  const actions = canAct ? player?.availableActions ?? [] : [];
  const kind: 'bet' | 'raise' | undefined = actions.includes('bet') ? 'bet' : actions.includes('raise') ? 'raise' : undefined;
  const allowAllIn = actions.includes('allIn');
  const committed = player?.streetCommitted ?? 0;
  const max = player?.maximumWager ?? committed;
  const min = kind ? player?.minimumWager ?? max : max;
  return { kind, allowAllIn, canWager: Boolean(kind || allowAllIn), committed, min, max };
}

type WagerLimits = ReturnType<typeof wagerLimits>;

export function wagerAction(limits: WagerLimits, text: string): TexasHoldemAction | null {
  if (!/^\d+$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isSafeInteger(amount) || amount < limits.min || amount > limits.max) return null;
  if (limits.allowAllIn && amount === limits.max) return { type: 'allIn' };
  return limits.kind ? { type: limits.kind, amount } : null;
}

export function adjustWager(limits: WagerLimits, amount: number, delta: number) {
  return Math.max(limits.min, Math.min(limits.max, (Number.isSafeInteger(amount) ? amount : limits.min) + delta));
}

export function chipGesture(deltaY: number, repeated: boolean) {
  if (deltaY >= 12) return -1;
  if (deltaY <= -12 || !repeated) return 1;
  return 0;
}
