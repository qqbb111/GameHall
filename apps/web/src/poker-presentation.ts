import { pokerSeatDistance, TEXAS_HOLDEM_BIG_BLIND, TEXAS_HOLDEM_SMALL_BLIND, type PokerSeat, type TexasHoldemAction, type TexasHoldemView } from '@gamehall/game-core';
import { collectPokerChips, pokerPayoutFrames, type PokerTableDetails, type PokerChipPacket } from './poker-chip-presentation';

export const pokerDesktopQuery = '(min-width: 901px) and (min-height: 501px)';
export const pokerShortLandscapeQuery = '(orientation: landscape) and (max-height: 500px)';
export const pokerPortraitQuery = '(orientation: portrait)';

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
  details?: PokerTableDetails;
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

export function newPokerHandFrames({ view, version }: PokerSnapshot, previousDealer?: PokerSeat): TableFrame[] {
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
  if (settled) {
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
    ...(previousDealer !== undefined && previousDealer !== view.dealerSeat ? { details: { previousDealer } } : {}),
  } as const;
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
  const { collected, frames: collection } = collectPokerChips(from, after, version, seatActions);
  frames.push(...collection);
  for (let index = from.communityCards.length; index < after.communityCards.length; index += 1) {
    const phase = index < 3 ? 'flop' : index === 3 ? 'turn' : 'river';
    const label = phase === 'flop' ? '翻牌' : phase === 'turn' ? '转牌' : '河牌';
    frames.push({ id: `${version}:street:${index}`, view: { ...collected, phase, communityCards: after.communityCards.slice(0, index + 1) },
      version, stage: 'street', label, ms: 245, dealingCard: after.communityCards[index]!.id });
  }
  const settlement = after.lastHandResult;
  if (!settlement || settlement.handNumber !== from.handNumber) return;
  frames.push(...pokerPayoutFrames(after, version));
}

export function pokerPresentationFrames(previous: PokerSnapshot, next: PokerSnapshot): TableFrame[] | null {
  const before = previous.view;
  const after = next.view;
  const version = next.version;
  if (version !== previous.version + 1 || after.result?.type === 'aborted') return null;
  if (after.actionSequence === before.actionSequence) {
    return after.handNumber !== before.handNumber ? null : [];
  }
  if (after.actionSequence !== before.actionSequence + 1) return null;
  const event = after.actionHistory.at(-1);
  if (!event || event.sequence !== after.actionSequence || event.handNumber !== before.handNumber) return null;
  if (event.action.type === 'readyNextHand') {
    if (after.handNumber === before.handNumber) return [];
    return after.handNumber === before.handNumber + 1 ? newPokerHandFrames(next, before.dealerSeat) : null;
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
    const inFlight = {
      ...actionView, turn: null,
      players: actionView.players.map((player) => player.seat === actor ? {
        ...player, streetCommitted: player.streetCommitted - added,
      } : player),
    };
    frames.push({
      id: `${version}:wager`, view: inFlight, version, stage: 'action', label: actionLabel, ms: 420,
      seatActions, transfers: [{ seat: actor, amount: added, toPot: false }],
      details: { collected: before.pot - before.players.reduce((sum, player) => sum + player.streetCommitted, 0) },
    });
  }
  const folding = action.type === 'fold' || action.type === 'resign';
  frames.push({
    id: `${version}:action`, view: actionView, version, stage: 'action', label: actionLabel,
    ms: added ? 100 : 220, seatActions,
    ...(folding ? { details: { foldedSeat: actor } } : {}),
  });
  if (before.phase !== after.phase) appendStreetFrames(frames, actionView, after, version, seatActions);
  return frames;
}
