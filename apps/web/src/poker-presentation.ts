import { pokerSeatDistance, type PokerSeat, type TexasHoldemAction, type TexasHoldemView } from '@gamehall/game-core';

export type ChipTransfer = { seat: number; amount: number; toPot: boolean; payout?: boolean };
export type TablePresentation = {
  id: string;
  stage?: 'deal' | 'action' | 'collect' | 'street' | 'showdown' | 'payout';
  label?: string;
  transfers?: ChipTransfer[];
  seatActions?: Partial<Record<PokerSeat, string>>;
  dealingCard?: number;
  dealt?: Partial<Record<PokerSeat, number>>;
  dealingSeat?: PokerSeat;
};
export type TableFrame = TablePresentation & { view: TexasHoldemView; version: number; ms: number };
export type PokerSnapshot = { view: TexasHoldemView; version: number };

export function describePokerAction(action: TexasHoldemAction, call = 0): string {
  if (action.type === 'call') return `跟注 ${call}`;
  if (action.type === 'bet') return `下注 ${action.amount}`;
  if (action.type === 'raise') return `加注至 ${action.amount}`;
  if (action.type === 'allIn') return '全下';
  if (action.type === 'check') return '过牌';
  if (action.type === 'readyNextHand') return '准备下一手';
  return '弃牌';
}

export function pokerSeatActions(view: TexasHoldemView) {
  const labels: TablePresentation['seatActions'] = {};
  for (const event of view.actionHistory ?? []) {
    if (event.handNumber === view.handNumber && event.street === view.phase) labels[event.actor] = describePokerAction(event.action, event.added);
  }
  return labels;
}

export function newPokerHandFrames({ view, version }: PokerSnapshot): TableFrame[] {
  const settled = view.phase === 'hand-complete' || view.phase === 'finished';
  const dealView: TexasHoldemView = settled ? {
    ...view, phase: 'preflop', communityCards: [], lastHandResult: null, result: null,
    players: view.players.map((player) => ({
      ...player, holeCards: player.seat === view.mySeat ? player.holeCards : null,
      holeCardCount: player.holeCards?.length || player.holeCardCount,
      stack: player.stack - (view.lastHandResult?.payouts.find(({ seat }) => seat === player.seat)?.amount ?? 0),
      streetCommitted: player.totalCommitted,
      eliminated: player.eliminated && !view.lastHandResult?.hands.some(({ seat }) => seat === player.seat),
    })),
  } : view;
  const order = dealView.players.filter((player) => !player.eliminated)
    .sort((left, right) => pokerSeatDistance(view.dealerSeat + 1, left.seat) - pokerSeatDistance(view.dealerSeat + 1, right.seat));
  const dealt: TablePresentation['dealt'] = {};
  const base = { stage: 'deal', label: '发底牌', view: dealView, version } as const;
  const frames: TableFrame[] = [{ ...base, id: `deal:${version}:0`, dealt: { ...dealt }, ms: 140 }];
  for (const count of [1, 2]) {
    for (const player of order) {
      dealt[player.seat] = count;
      frames.push({ ...base, id: `deal:${version}:${frames.length}`, dealt: { ...dealt }, dealingSeat: player.seat, ms: 145 });
    }
  }
  if (settled) appendStreetFrames(frames, dealView, view, version);
  return frames;
}

function appendStreetFrames(frames: TableFrame[], from: TexasHoldemView, after: TexasHoldemView, version: number, seatActions?: TablePresentation['seatActions']) {
  const payments = from.players.filter((item) => item.streetCommitted > 0).map((item) => ({ seat: item.seat, amount: item.streetCommitted, toPot: true }));
  if (payments.length) frames.push({ id: `${version}:collect`, view: from, version, stage: 'collect', label: '收取本轮筹码', ms: 305, transfers: payments, ...(seatActions ? { seatActions } : {}) });
  const collected: TexasHoldemView = { ...from, turn: null, players: from.players.map((item) => ({ ...item, streetCommitted: 0 })) };
  if (payments.length) frames.push({ id: `${version}:collected`, view: collected, version, stage: 'collect', label: '筹码已入池', ms: 140 });
  for (let index = from.communityCards.length; index < after.communityCards.length; index += 1) {
    const phase = index < 3 ? 'flop' : index === 3 ? 'turn' : 'river';
    const label = phase === 'flop' ? '翻牌' : phase === 'turn' ? '转牌' : '河牌';
    frames.push({ id: `${version}:street:${index}`, view: { ...collected, phase, communityCards: after.communityCards.slice(0, index + 1) },
      version, stage: 'street', label, ms: 245, dealingCard: after.communityCards[index]!.id });
  }
  const settlement = after.lastHandResult;
  if (!settlement || settlement.handNumber !== from.handNumber) return;
  if (settlement.reason === 'showdown') frames.push({ id: `${version}:showdown`, view: after, version, stage: 'showdown', label: '摊牌揭晓', ms: 680 });
  frames.push({ id: `${version}:payout`, view: after, version, stage: 'payout', label: '筹码派彩', ms: 385,
    transfers: settlement.payouts.map((payout) => ({ ...payout, toPot: false, payout: true })) });
}

export function pokerPresentationFrames(previous: PokerSnapshot, next: PokerSnapshot): TableFrame[] | null {
  const before = previous.view;
  const after = next.view;
  const version = next.version;
  if (after.actionSequence === before.actionSequence) {
    return after.handNumber !== before.handNumber || after.result?.type === 'aborted' ? null : [];
  }
  if (after.actionSequence !== before.actionSequence + 1) return null;
  const event = after.actionHistory.at(-1);
  if (!event || event.sequence !== after.actionSequence || event.handNumber !== before.handNumber) return null;
  if (event.action.type === 'readyNextHand') return after.handNumber === before.handNumber ? [] : newPokerHandFrames(next);
  const { actor, action, added } = event;
  const actionLabel = describePokerAction(action, added);
  const seatActions = { ...pokerSeatActions(before), [actor]: actionLabel };
  const frames: TableFrame[] = [];
  const actionView: TexasHoldemView = {
    ...before, pot: before.pot + added,
    players: before.players.map((item) => item.seat !== actor ? item : {
      ...item, folded: item.folded || action.type === 'fold' || action.type === 'resign', stack: item.stack - added,
      streetCommitted: item.streetCommitted + added, totalCommitted: item.totalCommitted + added, allIn: item.stack === added,
    }),
  };
  if (added) frames.push({ id: `${version}:wager`, view: before, version, stage: 'action', label: actionLabel, ms: 295,
    seatActions, transfers: [{ seat: actor, amount: added, toPot: false }] });
  frames.push({ id: `${version}:action`, view: actionView, version, stage: 'action', label: actionLabel, ms: added ? 165 : 270, seatActions });
  if (before.phase !== after.phase) appendStreetFrames(frames, actionView, after, version, seatActions);
  return frames;
}
