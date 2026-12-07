import { comparePokerHands, type PokerHandValue, type PokerSeat, type TexasHoldemHandResult } from '@gamehall/game-core';

const symbols: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const rank = (value: number) => symbols[value] ?? String(value);
const handTypes: Record<PokerHandValue['category'], string> = {
  'high-card': '高牌', pair: '一对', 'two-pair': '两对', 'three-of-a-kind': '三条',
  straight: '顺子', flush: '同花', 'full-house': '葫芦', 'four-of-a-kind': '四条', 'straight-flush': '同花顺',
};
const comparisonRanks: Record<PokerHandValue['category'], readonly string[]> = {
  'high-card': ['最高牌', '第二高牌', '第三高牌', '第四高牌', '第五高牌'],
  pair: ['对子', '踢脚牌', '第二踢脚', '第三踢脚'],
  'two-pair': ['大对', '小对', '踢脚牌'],
  'three-of-a-kind': ['三条', '踢脚牌', '第二踢脚'],
  straight: ['顺子高牌'], flush: ['同花高牌', '同花第二张', '同花第三张', '同花第四张', '同花第五张'],
  'full-house': ['葫芦三条', '葫芦对子'], 'four-of-a-kind': ['四条', '踢脚牌'],
  'straight-flush': ['同花顺高牌'],
};

function handLabel(hand: PokerHandValue) {
  const type = handTypes[hand.category];
  return hand.category === 'pair' ? `${type} ${rank(hand.tiebreakers[0]!)}` : type;
}

function categoryEvidence(hand: PokerHandValue) {
  const count = hand.category === 'two-pair' ? 2 : 1;
  const matching = new Set(hand.tiebreakers.slice(0, count));
  return ['straight', 'flush', 'full-house', 'straight-flush'].includes(hand.category)
    ? hand.bestFive : hand.bestFive.filter(card => matching.has(card.rank));
}

type ShowdownSummary = {
  primary: string;
  comparison?: string;
  context?: string;
  evidence?: ReadonlyMap<number, 'win' | 'compare'>;
};

export function pokerShowdownSummary(result: TexasHoldemHandResult, seat: PokerSeat, potIndex: number | undefined): ShowdownSummary | undefined {
  if (result.reason === 'fold') return result.winners.includes(seat) ? { primary: '其余玩家弃牌，收下底池' } : undefined;
  const winner = result.hands.find(hand => hand.seat === seat)?.value;
  if (!winner) return;
  const pot = potIndex === undefined ? undefined : result.pots[potIndex];
  if (!pot?.winners.includes(seat)) return { primary: handLabel(winner) };
  if (pot.winners.length > 1) return { primary: '牌力相同，平分此池' };
  if (pot.eligibleSeats.length === 1) return { primary: '唯一有资格获得此池' };
  const rival = result.hands
    .filter(hand => pot.eligibleSeats.includes(hand.seat) && !pot.winners.includes(hand.seat))
    .sort((left, right) => comparePokerHands(right.value, left.value))[0]?.value;
  if (!rival || comparePokerHands(winner, rival) <= 0) return { primary: handLabel(winner) };

  const evidence = new Map<number, 'win' | 'compare'>();
  const distinctCategories = winner.category !== rival.category;
  const difference = winner.tiebreakers.findIndex((value, index) => value !== rival.tiebreakers[index]);
  if (distinctCategories) {
    categoryEvidence(rival).forEach(card => evidence.set(card.id, 'compare'));
    categoryEvidence(winner).forEach(card => evidence.set(card.id, 'win'));
  } else {
    rival.bestFive.filter(card => card.rank === rival.tiebreakers[difference]).forEach(card => evidence.set(card.id, 'compare'));
    winner.bestFive.filter(card => card.rank === winner.tiebreakers[difference]).forEach(card => evidence.set(card.id, 'win'));
  }
  if (distinctCategories || (winner.category === 'pair' && difference === 0) || difference < 0) {
    return { primary: handLabel(winner), comparison: handLabel(rival), evidence };
  }
  const deciding = comparisonRanks[winner.category][difference] ?? '关键牌';
  const sharedType = winner.category === 'two-pair' && difference >= 2
    ? `两对 ${rank(winner.tiebreakers[0]!)} / ${rank(winner.tiebreakers[1]!)}`
    : (winner.category === 'three-of-a-kind' || winner.category === 'four-of-a-kind') && difference > 0
      ? `${handTypes[winner.category]} ${rank(winner.tiebreakers[0]!)}` : handLabel(winner);
  return {
    context: `同为${sharedType}`,
    primary: `${deciding} ${rank(winner.tiebreakers[difference]!)}`,
    comparison: rank(rival.tiebreakers[difference]!),
    evidence,
  };
}
