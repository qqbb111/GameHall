import {
  buildTexasHoldemPots, comparePokerHands, evaluatePokerHand,
  type PokerActionEvent, type PokerActionType, type PokerCard, type PokerSeat, type TexasHoldemAction, type TexasHoldemView,
} from './texas-holdem';

export type PokerLevel = 'easy' | 'normal' | 'hard';
export type PokerObservation = {
  seat: PokerSeat;
  hole: PokerCard[];
  board: PokerCard[];
  opponents: PokerSeat[];
  pools: Array<{ weight: number; eligible: PokerSeat[] }>;
  options: PokerActionType[];
  pot: number;
  call: number;
  committed: number;
  min: number;
  max: number;
  inPosition: boolean;
  actions: PokerActionEvent[];
};
export type PokerDecision = { action: TexasHoldemAction; equity: number; potOdds: number; samples: number; reason: string; pots: number };

const deck: PokerCard[] = (['S', 'H', 'D', 'C'] as const).flatMap((suit, index) =>
  Array.from({ length: 13 }, (_, rank) => ({ id: 13 * index + rank, suit, rank: rank + 2 })));
const strategy = {
  easy: { samples: 80, margin: -.08, attack: .66, size: .42, bluff: 0 },
  normal: { samples: 160, margin: -.015, attack: .60, size: .56, bluff: .035 },
  hard: { samples: 320, margin: .015, attack: .55, size: .72, bluff: .09 },
};

export function observePokerTurn(view: TexasHoldemView): PokerObservation | null {
  const seat = view.mySeat;
  if (view.turn !== seat) return null;
  const player = view.players.find((item) => item.seat === seat);
  if (!player || player.holeCards?.length !== 2) return null;
  const opponents = view.players.filter((item) => item.seat !== seat && !item.folded && !item.eliminated).map((item) => item.seat);
  const call = Math.min(player.toCall, player.stack);
  const contributors = view.players.map((item) => ({
    seat: item.seat, folded: item.folded, totalCommitted: item.totalCommitted + (item.seat === seat ? call : 0),
  }));
  const order = [...opponents, seat].sort((left, right) => ((left - view.dealerSeat + 3) % 4) - ((right - view.dealerSeat + 3) % 4));
  return {
    seat, hole: player.holeCards, board: view.communityCards, opponents,
    pools: buildTexasHoldemPots(contributors).map((pool) => ({ weight: pool.amount, eligible: pool.eligibleSeats })),
    options: player.availableActions, pot: view.pot, call, committed: player.streetCommitted,
    min: player.minimumWager ?? 0, max: player.maximumWager ?? 0,
    inPosition: order.at(-1) === seat,
    actions: view.actionHistory.filter((event) => event.handNumber === view.handNumber).slice(-12),
  };
}

export function fallbackPokerAction(observation: PokerObservation): TexasHoldemAction {
  return { type: observation.options.includes('check') ? 'check' : 'fold' };
}

function aggression(observation: PokerObservation, seat: PokerSeat): number {
  return observation.actions.filter(({ actor, action }) => actor === seat && ['bet', 'raise', 'allIn'].includes(action.type)).length;
}

function preflopStrength([first, second]: PokerCard[]): number {
  if (!first || !second) return 0;
  const high = Math.max(first.rank, second.rank);
  const low = Math.min(first.rank, second.rank);
  return high + low * .5 + (high === low ? 7 : 0) + (first.suit === second.suit ? 2 : 0) + (high - low <= 2 ? 1 : 0);
}

export function choosePokerAction(observation: PokerObservation, level: PokerLevel, random = Math.random): PokerDecision {
  const { samples, margin, attack, size, bluff } = strategy[level];
  const { seat, hole, board, opponents, options, call, committed, min, max, pot, inPosition } = observation;
  const known = new Set([...hole, ...board].map((card) => card.id));
  const unseen = deck.filter((card) => !known.has(card.id));
  const eligible = observation.pools.filter((pool) => pool.eligible.includes(seat));
  const pools = eligible.length ? eligible : [{ weight: 1, eligible: [seat, ...opponents] }];
  const poolSum = pools.reduce((sum, pool) => sum + pool.weight, 0);
  const opponentPressure = opponents.map((opponent) => aggression(observation, opponent));
  let totalShare = 0;
  for (let trial = 0; trial < samples; trial += 1) {
    const available = unseen.slice();
    const draw = () => {
      const index = Math.floor(random() * available.length);
      const card = available[index]!;
      available[index] = available.at(-1)!;
      available.pop();
      return card;
    };
    const runout = [...board];
    while (runout.length < 5) runout.push(draw());
    const mine = evaluatePokerHand([...hole, ...runout]);
    const ratings = new Map(opponents.map((opponent, index) => {
      let hand = [draw(), draw()];
      const pressure = opponentPressure[index] ?? 0;
      if (level !== 'easy' && pressure > 0 && random() < Math.min(.85, pressure * (level === 'hard' ? .42 : .24))) {
        let alternative = [draw(), draw()];
        if (preflopStrength(alternative) > preflopStrength(hand)) [hand, alternative] = [alternative, hand];
        available.push(...alternative);
      }
      return [opponent, comparePokerHands(evaluatePokerHand([...hand, ...runout]), mine)] as const;
    }));
    for (const pool of pools) {
      const opponentsInPot = pool.eligible.flatMap((eligibleSeat) => ratings.get(eligibleSeat) ?? []);
      if (opponentsInPot.some((comparison) => comparison > 0)) continue;
      totalShare += pool.weight / (1 + opponentsInPot.filter((comparison) => comparison === 0).length) / poolSum;
    }
  }

  const equity = Math.min(1, totalShare / samples);
  const contestablePot = eligible.reduce((sum, pool) => sum + pool.weight, 0);
  const potOdds = Math.min(1, call / Math.max(1, contestablePot || call + pot));
  const pressure = opponentPressure.reduce((sum, value) => sum + value, 0);
  const threshold = attack + (inPosition ? -.04 : .03) + Math.min(.1, pressure * .019);
  const permittedWager = options.includes('bet') ? 'bet' : options.includes('raise') ? 'raise' : null;
  const mayBluff = permittedWager && inPosition && opponents.length === 1 && call === 0 && equity < .5 && random() < bluff;
  const weightedEquity = equity + (board.length === 0 ? (preflopStrength(hole) - 17) * .004 : 0);
  let action = fallbackPokerAction(observation);
  let reason = action.type === 'check' ? '无需补筹码，可以先看下一张牌。' : '当前跟注成本相对较高，可以保留筹码。';
  if (permittedWager && (weightedEquity > threshold || mayBluff)) {
    const amount = Math.max(min, Math.min(max, committed + call + Math.round((pot + call) * (mayBluff ? .35 : size))));
    action = { type: permittedWager, amount };
    reason = mayBluff ? '你的位置较靠后，可以用小额投入试探对手。' : '估算底池份额较高，可以考虑主动投入。';
  } else if (options.includes('call') && equity + margin >= potOdds) {
    action = { type: 'call' };
    reason = '估算底池份额达到当前跟注所需比例。';
  } else if (options.includes('allIn') && call > 0 && !options.includes('call') && equity + margin >= potOdds) {
    action = { type: 'allIn' };
    reason = '估算底池份额达到跟注所需比例，跟注需要投入剩余筹码。';
  }
  return { action, equity, potOdds, samples, reason, pots: pools.length };
}
