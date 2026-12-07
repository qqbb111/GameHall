import { createPokerDeck, evaluatePokerHand, type PokerSeat, type TexasHoldemHandResult } from '@gamehall/game-core';
import { expect, it } from 'vitest';
import { pokerShowdownSummary } from './poker-showdown-summary';

const deck = createPokerDeck();
const cards = (codes: string) => codes.split(' ').map((code) => {
  const suit = code.at(-1);
  const rank = code.slice(0, -1).replace('A', '14').replace('K', '13').replace('Q', '12').replace('J', '11');
  const card = deck.find((candidate) => candidate.suit === suit && candidate.rank === Number(rank));
  if (!card) throw new Error(`Unknown card ${code}`);
  return card;
});
const hand = (seat: PokerSeat, codes: string) => ({ seat, value: evaluatePokerHand(cards(codes)) });

function result(winner: string, rival: string): TexasHoldemHandResult {
  return {
    handNumber: 1, reason: 'showdown', winners: [0],
    payouts: [{ seat: 0, amount: 40 }],
    pots: [{ amount: 40, eligibleSeats: [0, 1], winners: [0] }],
    hands: [hand(0, winner), hand(1, rival)],
  };
}

it('compares different pairs using their ranks and highlights both constituent pairs', () => {
  const handResult = result('JS JH AC 9D 3C', '5S 5H AC 9D 3C');
  const summary = pokerShowdownSummary(handResult, 0, 0);
  expect(summary).toEqual({
    primary: '一对 J', comparison: '一对 5',
    evidence: new Map([
      ...cards('5S 5H').map(({ id }) => [id, 'compare'] as const),
      ...cards('JS JH').map(({ id }) => [id, 'win'] as const),
    ]),
  });
});

it.each([
  ['高牌', 'AS KC JH 9D 3C', 'QS KC JH 9D 3C', '最高牌 A', 'K', 'AS', 'KC'],
  ['一对 A', 'AS AH KC 9D 3C', 'AS AH QC 9D 3C', '踢脚牌 K', 'Q', 'KC', 'QC'],
  ['两对', 'AS AH 9C 9D 3C', 'AS AH 8C 8D 3C', '小对 9', '8', '9C 9D', '8C 8D'],
  ['三条 A', 'AS AH AC 9D 3C', 'AS AH AC 8D 3C', '踢脚牌 9', '8', '9D', '8D'],
  ['顺子', '2C 3D 4S 5C 6H', 'AH 2C 3D 4S 5C', '顺子高牌 6', '5', '6H', '5C'],
  ['同花', 'AS KS JS 9S 3S', 'AS QS JS 9S 3S', '同花第二张 K', 'Q', 'KS', 'QS'],
  ['葫芦', 'AS AH AC 9D 9C', 'AS AH AC 8D 8C', '葫芦对子 9', '8', '9C 9D', '8C 8D'],
  ['四条 A', 'AS AH AC AD 9C', 'AS AH AC AD 8C', '踢脚牌 9', '8', '9C', '8C'],
  ['同花顺', '9S 8S 7S 6S 5S', '8S 7S 6S 5S 4S', '同花顺高牌 9', '8', '9S', '8S'],
])('explains the first deciding value when both hands are %s', (context, winner, rival, primary, comparison, winningCards, comparingCards) => {
  const handResult = result(winner, rival);
  expect(pokerShowdownSummary(handResult, 0, 0)).toEqual({
    context: `同为${context}`, primary, comparison,
    evidence: new Map([
      ...cards(comparingCards).map(({ id }) => [id, 'compare'] as const),
      ...cards(winningCards).map(({ id }) => [id, 'win'] as const),
    ]),
  });
});

it('compares each winner against the strongest player eligible for their pot', () => {
  const handResult = result('AS AH KC JD 3C', 'QC QS KC JD 3C');
  handResult.hands.push(
    hand(2, '9S 7S 5S 3S 2S'),
    hand(3, 'AS AH QC JD 3C'),
  );
  handResult.winners = [2, 0];
  handResult.payouts = [{ seat: 2, amount: 40 }, { seat: 0, amount: 30 }];
  handResult.pots = [
    { amount: 40, eligibleSeats: [0, 1, 2, 3], winners: [2] },
    { amount: 30, eligibleSeats: [0, 1, 3], winners: [0] },
  ];
  expect(pokerShowdownSummary(handResult, 2, 0)).toMatchObject({ primary: '同花', comparison: '一对 A' });
  expect(pokerShowdownSummary(handResult, 0, 1)).toMatchObject({ context: '同为一对 A', primary: '踢脚牌 K', comparison: 'Q' });
  expect(pokerShowdownSummary(handResult, 0, undefined)).toEqual({ primary: '一对 A' });
});

it('shows no deciding cards for equal hands, uncontested pots or a win by fold', () => {
  const handResult = result('AS AH KC JD 3C', 'AC AD KC JD 3C');
  handResult.winners = [0, 1];
  handResult.payouts = [{ seat: 0, amount: 20 }, { seat: 1, amount: 20 }];
  handResult.pots[0]!.winners = [0, 1];
  expect(pokerShowdownSummary(handResult, 0, 0)).toEqual({ primary: '牌力相同，平分此池' });
  expect(pokerShowdownSummary(handResult, 1, 0)).toEqual({ primary: '牌力相同，平分此池' });

  handResult.pots.push({ amount: 20, eligibleSeats: [0], winners: [0] });
  expect(pokerShowdownSummary(handResult, 0, 1)).toEqual({ primary: '唯一有资格获得此池' });

  const fold: TexasHoldemHandResult = { ...handResult, reason: 'fold', hands: [], winners: [0] };
  expect(pokerShowdownSummary(fold, 0, 0)).toEqual({ primary: '其余玩家弃牌，收下底池' });
  expect(pokerShowdownSummary(fold, 1, 0)).toBeUndefined();
});
