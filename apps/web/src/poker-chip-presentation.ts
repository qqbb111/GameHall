import { comparePokerHands, splitPokerPot, type PokerCard, type PokerHandValue, type PokerSeat, type TexasHoldemHandResult, type TexasHoldemView } from '@gamehall/game-core';
import type { ChipTransfer, TableFrame, TablePresentation } from './poker-presentation';

export const pokerChipValues = [100, 25, 5, 1] as const;
export type PokerChipPile = { value: typeof pokerChipValues[number]; count: number };
export type PokerChipPacket = PokerChipPile & { delay: number; arrival: number };
export type PokerRefund = { from: number; to: number };
type SeatAwards = Partial<Record<PokerSeat, number>>;

export type PokerTableDetails = {
  collected?: number;
  potPiles?: PokerChipPile[];
  landingPiles?: PokerChipPile[];
  refunds?: Partial<Record<PokerSeat, PokerRefund>>;
  paidAwards?: SeatAwards;
  focus?: number;
  awaitingPayout?: boolean;
  chipMotionId?: string;
  foldedSeat?: PokerSeat;
  previousDealer?: PokerSeat;
};

export const payoutSlideTime = 200;
export const payoutHoldTime = 600;
export const payoutFadeTime = 180;
export const payoutCountTime = 500;

export function pokerChipPiles(amount: number): PokerChipPile[] {
  return pokerChipValues.flatMap((value) => {
    const count = Math.floor(amount / value);
    amount %= value;
    return count ? [{ value, count }] : [];
  });
}

function combinePiles(piles: readonly PokerChipPile[]) {
  return pokerChipValues.flatMap((value) => {
    const count = piles.reduce((sum, pile) => sum + (pile.value === value ? pile.count : 0), 0);
    return count ? [{ value, count }] : [];
  });
}

export function payoutPackets(amount: number): PokerChipPacket[] {
  const piles = pokerChipPiles(amount);
  let remainingSingles = 10 - piles.length;
  const packets = piles.flatMap(({ value, count }) => {
    const singles = Math.min(count - 1, remainingSingles, 3);
    remainingSingles -= singles;
    return [...Array.from({ length: singles }, () => ({ value, count: 1 })), { value, count: count - singles }];
  });
  return packets.map((packet, index) => ({
    ...packet,
    delay: index * 46,
    arrival: 840 - (packets.length - 1 - index) * 24,
  }));
}

export function tablePayouts(view: TexasHoldemView) {
  const result = view.lastHandResult;
  if (!result) return [];
  const shares = result.pots.flatMap((pot, potIndex) => splitPokerPot(pot, view.dealerSeat)
    .filter(({ amount }) => amount > 0).map((payout) => ({ ...payout, potIndex })));
  // Render old settled snapshots against their stored ledger if its split differs.
  const agrees = shares.reduce((sum, share) => sum + share.amount, 0) === view.pot
    && result.payouts.every((payout) => shares.reduce((sum, share) =>
      sum + (share.seat === payout.seat ? share.amount : 0), 0) === payout.amount);
  return agrees ? shares : result.payouts.map((payout) => ({ ...payout, potIndex: undefined }));
}

export function pokerPotLabel(index: number | undefined, count: number): string {
  if (index === undefined || count <= 1) return '底池';
  if (index === 0) return '主池';
  return count === 2 ? '边池' : `边池 ${index}`;
}

const rankSymbols: Partial<Record<number, string>> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J' };
const rankSymbol = (rank: number) => rankSymbols[rank] ?? String(rank);

export function describePokerHand(hand: PokerHandValue) {
  const ranks = hand.tiebreakers;
  const primary = ranks[0]!;
  const first = rankSymbol(primary);
  const second = ranks[1] === undefined ? '' : rankSymbol(ranks[1]);
  const titles: Record<PokerHandValue['category'], string> = {
    'high-card': `${first} 高牌`,
    pair: `一对${first}`,
    'two-pair': `两对 ${first} / ${second}`,
    'three-of-a-kind': `三条${first}`,
    straight: `${first} 高顺子`,
    flush: `${first} 高同花`,
    'full-house': `葫芦 ${first} / ${second}`,
    'four-of-a-kind': `四条${first}`,
    'straight-flush': `${first} 高同花顺`,
  };
  const straight = hand.category === 'straight' || hand.category === 'straight-flush';
  const order = !straight ? ranks : primary === 5 ? [5, 4, 3, 2, 14] : Array.from({ length: 5 }, (_, index) => primary - index);
  return {
    title: titles[hand.category],
    cards: order.flatMap((rank) => hand.bestFive.filter((card: PokerCard) => card.rank === rank)),
  };
}

const comparisonRanks: Record<PokerHandValue['category'], readonly string[]> = {
  'high-card': ['最高牌'],
  pair: ['对子', '踢脚', '第二踢脚', '第三踢脚'],
  'two-pair': ['大对', '小对', '踢脚'],
  'three-of-a-kind': ['三条', '踢脚', '第二踢脚'],
  straight: ['顺子最高牌'],
  flush: ['同花最高牌'],
  'full-house': ['葫芦三条', '葫芦对子'],
  'four-of-a-kind': ['四条', '踢脚'],
  'straight-flush': ['同花顺最高牌'],
};

export function explainPokerWin(result: TexasHoldemHandResult, seat: PokerSeat, potIndex: number | undefined): {
  title: string; cards: PokerCard[]; comparison?: string;
} | undefined {
  if (result.reason === 'fold') return { title: '其他玩家已弃牌', cards: [] };
  const winner = result.hands.find((hand) => hand.seat === seat)?.value;
  if (!winner) return;
  const description = describePokerHand(winner);
  const pot = potIndex === undefined ? undefined : result.pots[potIndex];
  if (!pot?.winners.includes(seat)) return description;
  if (pot.winners.length > 1) return { ...description, comparison: '牌力相同，平分此池' };
  if (pot.eligibleSeats.length === 1) return { ...description, comparison: '唯一有资格争夺此池' };
  const challenger = result.hands
    .filter((hand) => pot.eligibleSeats.includes(hand.seat) && !pot.winners.includes(hand.seat))
    .sort((a, b) => comparePokerHands(b.value, a.value))[0]?.value;
  if (!challenger || comparePokerHands(winner, challenger) <= 0) return description;
  if (winner.category !== challenger.category) return { ...description, comparison: `胜过${describePokerHand(challenger).title}` };
  const difference = winner.tiebreakers.findIndex((rank, index) => rank !== challenger.tiebreakers[index]);
  const winningRank = winner.tiebreakers[difference];
  const losingRank = challenger.tiebreakers[difference];
  if (winningRank === undefined || losingRank === undefined) return description;
  const label = comparisonRanks[winner.category][difference] ?? `第 ${difference + 1} 张`;
  return { ...description, comparison: `${label} ${rankSymbol(winningRank)} > ${rankSymbol(losingRank)}` };
}

export function collectPokerChips(from: TexasHoldemView, after: TexasHoldemView, version: number, seatActions: TablePresentation['seatActions']) {
  const transfers: ChipTransfer[] = [];
  const refunds: PokerTableDetails['refunds'] = {};
  let earlierPilesRefund = 0;
  let totalRefund = 0;
  const settling = after.lastHandResult?.handNumber === from.handNumber;
  for (const player of from.players) {
    const net = after.players.find(({ seat }) => seat === player.seat)?.totalCommitted ?? player.totalCommitted;
    const refund = settling ? Math.max(0, player.totalCommitted - net) : 0;
    const streetRefund = Math.min(refund, player.streetCommitted);
    const earlierRefund = refund - streetRefund;
    const collect = player.streetCommitted - streetRefund;
    totalRefund += refund;
    earlierPilesRefund += earlierRefund;
    if (collect) transfers.push({ seat: player.seat, amount: collect, toPot: true, sourceAmount: player.streetCommitted });
    if (streetRefund) transfers.push({ seat: player.seat, amount: streetRefund, toPot: false, refund: 'wager', sourceAmount: player.streetCommitted });
    if (earlierRefund) transfers.push({ seat: player.seat, amount: earlierRefund, toPot: false, refund: 'pot' });
    if (refund) refunds[player.seat] = { from: player.stack, to: player.stack + refund };
  }
  const collected = {
    ...from,
    turn: null,
    pot: from.pot - totalRefund,
    players: from.players.map((player) => {
      const refund = refunds[player.seat];
      return {
        ...player,
        streetCommitted: 0,
        ...(refund ? {
          stack: refund.to,
          totalCommitted: player.totalCommitted - (refund.to - refund.from),
          allIn: false,
        } : {}),
      };
    }),
  };
  if (!transfers.length) return { collected, frames: [] };
  const oldPot = from.pot - from.players.reduce((sum, player) => sum + player.streetCommitted, 0) - earlierPilesRefund;
  const landingPiles = settling
    ? combinePiles(tablePayouts(after).flatMap(({ amount }) => pokerChipPiles(amount)))
    : pokerChipPiles(collected.pot);
  const base = { version, stage: 'collect', ...(seatActions ? { seatActions } : {}) } as const;
  const frames: TableFrame[] = [{
    ...base, id: `${version}:collect`, view: { ...from, turn: null, players: collected.players.map((player) => ({
      ...player, stack: refunds[player.seat]?.from ?? player.stack,
    })) },
    label: '收取本轮筹码', ms: 520, transfers, details: { collected: oldPot, landingPiles },
  }, {
    ...base, id: `${version}:collected`, view: collected, ms: totalRefund > 0 ? payoutCountTime : 80,
    label: totalRefund > 0 ? '退回未跟注筹码' : '筹码已入池',
    details: { collected: collected.pot, potPiles: landingPiles, refunds },
  }];
  return { collected, frames };
}

export function pokerPayoutFrames(view: TexasHoldemView, version: number): TableFrame[] {
  const shares = tablePayouts(view).map((share) => ({ ...share, packets: payoutPackets(share.amount) }));
  if (!shares.length) return [];
  const frames: TableFrame[] = [];
  const base = { view, version } as const;
  const remainingPiles = (from: number, packets: readonly PokerChipPile[] = []) =>
    combinePiles([...packets, ...shares.slice(from).flatMap((share) => share.packets)]);
  const push = (suffix: string, ms: number, piles: PokerChipPile[], details: PokerTableDetails, stage: 'showdown' | 'payout', transfers?: ChipTransfer[]) => {
    frames.push({
      ...base, stage, id: `${version}:${suffix}`, label: stage === 'showdown' ? '摊牌揭晓' : '筹码派彩', ms,
      details: { ...details, awaitingPayout: true, collected: piles.reduce((sum, { count, value }) => sum + count * value, 0), potPiles: piles },
      ...(transfers ? { transfers } : {}),
    });
  };
  if (view.lastHandResult?.reason === 'showdown') {
    push('reveal', 220, remainingPiles(0), {}, 'showdown');
    push('focus', 680, remainingPiles(0), { focus: 0 }, 'showdown');
  }
  const credited: SeatAwards = {};
  for (const [index, share] of shares.entries()) {
    const chipMotionId = `${version}:payout:${index}`;
    const transfers: ChipTransfer[] = [{ seat: share.seat, amount: share.amount, toPot: false, payout: true, packets: share.packets }];
    for (const [packetIndex, packet] of share.packets.entries()) {
      const ms = (share.packets[packetIndex + 1]?.delay ?? 840) - packet.delay;
      push(`flight:${index}:${packetIndex}`, ms, remainingPiles(index + 1, share.packets.slice(packetIndex + 1)),
        { paidAwards: { ...credited }, focus: index, chipMotionId }, 'payout', transfers);
    }
    credited[share.seat] = (credited[share.seat] ?? 0) + share.amount;
    push(`credit:${index}`, index === shares.length - 1 ? payoutHoldTime + payoutCountTime : 300, remainingPiles(index + 1),
      { paidAwards: { ...credited }, focus: index }, 'payout');
  }
  return frames;
}
