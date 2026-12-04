import { pokerSeatDistance, TEXAS_HOLDEM_BIG_BLIND, TEXAS_HOLDEM_SMALL_BLIND, type PokerSeat, type TexasHoldemAction, type TexasHoldemView } from '@gamehall/game-core';
import { desktopCollection, desktopPayoutFrames, type DesktopTableDetails, type PokerChipPacket } from './poker-desktop-presentation';

export const pokerDesktopQuery = '(min-width: 901px) and (min-height: 501px)';

export type ChipTransfer = { seat: number; amount: number; toPot: boolean; payout?: boolean; refund?: 'pot' | 'wager'; packets?: PokerChipPacket[]; sourceAmount?: number };
export type TablePresentation = {
  id: string;
  stage?: 'deal' | 'action' | 'collect' | 'street' | 'showdown' | 'payout';
  label?: string;
  transfers?: ChipTransfer[];
  seatActions?: Partial<Record<PokerSeat, string>>;
  dealingCard?: number;
  dealt?: Partial<Record<PokerSeat, number>>;
  dealingSeat?: PokerSeat;
  desktop?: DesktopTableDetails;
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

export function newPokerHandFrames({ view, version }: PokerSnapshot, desktop = false, previousDealer?: PokerSeat): TableFrame[] {
  const settled = view.phase === 'hand-complete' || view.phase === 'finished';
  let dealView: TexasHoldemView = settled ? {
    ...view, phase: 'preflop', communityCards: [], lastHandResult: null, result: null,
    players: view.players.map((player) => ({
      ...player, holeCards: player.seat === view.mySeat ? player.holeCards : null,
      holeCardCount: player.holeCards?.length || player.holeCardCount,
      stack: player.stack - (view.lastHandResult?.payouts.find(({ seat }) => seat === player.seat)?.amount ?? 0),
      streetCommitted: player.totalCommitted,
      eliminated: player.eliminated && !view.lastHandResult?.hands.some(({ seat }) => seat === player.seat),
    })),
  } : view;
  if (settled && desktop) {
    const players = dealView.players.map((player) => {
      const blind = player.seat === view.smallBlindSeat ? TEXAS_HOLDEM_SMALL_BLIND : player.seat === view.bigBlindSeat ? TEXAS_HOLDEM_BIG_BLIND : 0;
      const posted = Math.min(player.stack + player.totalCommitted, blind);
      const excess = Math.max(0, posted - player.totalCommitted);
      return {
        ...player, stack: player.stack - excess, totalCommitted: player.totalCommitted + excess,
        streetCommitted: player.streetCommitted + excess,
      };
    });
    dealView = { ...dealView, players, pot: players.reduce((sum, player) => sum + player.totalCommitted, 0) };
  }
  const order = dealView.players.filter((player) => !player.eliminated)
    .sort((left, right) => pokerSeatDistance(view.dealerSeat + 1, left.seat) - pokerSeatDistance(view.dealerSeat + 1, right.seat));
  const dealt: TablePresentation['dealt'] = {};
  const base = {
    stage: 'deal', label: '发底牌', view: dealView, version,
    ...(desktop && previousDealer !== undefined && previousDealer !== view.dealerSeat ? { desktop: { previousDealer } } : {}),
  } as const;
  const frames: TableFrame[] = [{ ...base, id: `deal:${version}:0`, dealt: { ...dealt }, ms: 140 }];
  for (const count of [1, 2]) {
    for (const player of order) {
      dealt[player.seat] = count;
      frames.push({ ...base, id: `deal:${version}:${frames.length}`, dealt: { ...dealt }, dealingSeat: player.seat, ms: 145 });
    }
  }
  if (settled) appendStreetFrames(frames, dealView, view, version, undefined, desktop);
  return frames;
}

function appendStreetFrames(frames: TableFrame[], from: TexasHoldemView, after: TexasHoldemView, version: number, seatActions?: TablePresentation['seatActions'], desktop = false) {
  const transition = desktop ? desktopCollection(from, after, version, seatActions) : undefined;
  const collected = transition?.collected ?? { ...from, turn: null, players: from.players.map((item) => ({ ...item, streetCommitted: 0 })) };
  if (transition) {
    frames.push(...transition.frames);
  } else {
    const payments = from.players.filter((item) => item.streetCommitted > 0).map((item) => ({ seat: item.seat, amount: item.streetCommitted, toPot: true }));
    if (payments.length) frames.push({ id: `${version}:collect`, view: from, version, stage: 'collect', label: '收取本轮筹码', ms: 305, transfers: payments, ...(seatActions ? { seatActions } : {}) });
    if (payments.length) frames.push({ id: `${version}:collected`, view: collected, version, stage: 'collect', label: '筹码已入池', ms: 140 });
  }
  for (let index = from.communityCards.length; index < after.communityCards.length; index += 1) {
    const phase = index < 3 ? 'flop' : index === 3 ? 'turn' : 'river';
    const label = phase === 'flop' ? '翻牌' : phase === 'turn' ? '转牌' : '河牌';
    frames.push({ id: `${version}:street:${index}`, view: { ...collected, phase, communityCards: after.communityCards.slice(0, index + 1) },
      version, stage: 'street', label, ms: 245, dealingCard: after.communityCards[index]!.id });
  }
  const settlement = after.lastHandResult;
  if (!settlement || settlement.handNumber !== from.handNumber) return;
  if (desktop) {
    frames.push(...desktopPayoutFrames(after, version));
    return;
  }
  if (settlement.reason === 'showdown') frames.push({ id: `${version}:showdown`, view: after, version, stage: 'showdown', label: '摊牌揭晓', ms: 680 });
  frames.push({ id: `${version}:payout`, view: after, version, stage: 'payout', label: '筹码派彩', ms: 385,
    transfers: settlement.payouts.map((payout) => ({ ...payout, toPot: false, payout: true })) });
}

export function pokerPresentationFrames(previous: PokerSnapshot, next: PokerSnapshot, desktop = false): TableFrame[] | null {
  const before = previous.view;
  const after = next.view;
  const version = next.version;
  if (desktop && (version !== previous.version + 1 || after.result?.type === 'aborted')) return null;
  if (after.actionSequence === before.actionSequence) {
    return after.handNumber !== before.handNumber || after.result?.type === 'aborted' ? null : [];
  }
  if (after.actionSequence !== before.actionSequence + 1) return null;
  const event = after.actionHistory.at(-1);
  if (!event || event.sequence !== after.actionSequence || event.handNumber !== before.handNumber) return null;
  if (event.action.type === 'readyNextHand') {
    if (after.handNumber === before.handNumber) return [];
    return after.handNumber === before.handNumber + 1 ? newPokerHandFrames(next, desktop, before.dealerSeat) : null;
  }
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
  if (added) {
    const inFlight = desktop ? {
      ...actionView, turn: null,
      players: actionView.players.map((player) => player.seat === actor ? {
        ...player, streetCommitted: player.streetCommitted - added,
      } : player),
    } : before;
    frames.push({
      id: `${version}:wager`, view: inFlight, version, stage: 'action', label: actionLabel, ms: desktop ? 420 : 295,
      seatActions, transfers: [{ seat: actor, amount: added, toPot: false }],
      ...(desktop ? { desktop: { collected: before.pot - before.players.reduce((sum, player) => sum + player.streetCommitted, 0) } } : {}),
    });
  }
  const folding = action.type === 'fold' || action.type === 'resign';
  frames.push({
    id: `${version}:action`, view: actionView, version, stage: 'action', label: actionLabel,
    ms: desktop ? added ? 100 : 220 : added ? 165 : 270, seatActions,
    ...(desktop && folding ? { desktop: { foldedSeat: actor } } : {}),
  });
  if (before.phase !== after.phase) appendStreetFrames(frames, actionView, after, version, seatActions, desktop);
  return frames;
}
