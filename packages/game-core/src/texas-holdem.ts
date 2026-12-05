import { isExactObject, ruleError, type ApplyResult, type GameDefinition } from './types';

export const TEXAS_HOLDEM_SEATS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
export type PokerSeat = typeof TEXAS_HOLDEM_SEATS[number];
export type PokerSuit = 'S' | 'H' | 'D' | 'C';
export type PokerCard = { id: number; suit: PokerSuit; rank: number };
export type PokerPhase = 'preflop' | 'flop' | 'turn' | 'river' | 'hand-complete' | 'finished';
export type PokerActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allIn' | 'readyNextHand';
export type TexasHoldemAction =
  | { type: 'fold' | 'check' | 'call' | 'allIn' | 'readyNextHand' | 'resign' }
  | { type: 'bet' | 'raise'; amount: number };
export type PokerActionEvent = {
  sequence: number;
  handNumber: number;
  street: PokerPhase;
  actor: PokerSeat;
  action: TexasHoldemAction;
  added: number;
};

export type PokerPlayer = {
  seat: PokerSeat;
  stack: number;
  holeCards: PokerCard[];
  folded: boolean;
  allIn: boolean;
  eliminated: boolean;
  totalCommitted: number;
  streetCommitted: number;
  actedThisRound: boolean;
};
export type PokerPot = { amount: number; eligibleSeats: PokerSeat[] };
export type PokerPotResult = PokerPot & { winners: PokerSeat[] };
export type PokerPayout = { seat: PokerSeat; amount: number };
export type PokerHandCategory = 'high-card' | 'pair' | 'two-pair' | 'three-of-a-kind' | 'straight' | 'flush' | 'full-house' | 'four-of-a-kind' | 'straight-flush';
export type PokerHandValue = { category: PokerHandCategory; tiebreakers: number[]; label: string; bestFive: PokerCard[] };
export type PokerShowdownHand = { seat: PokerSeat; value: PokerHandValue };
export type TexasHoldemHandResult = {
  handNumber: number;
  reason: 'showdown' | 'fold';
  winners: PokerSeat[];
  payouts: PokerPayout[];
  pots: PokerPotResult[];
  hands: PokerShowdownHand[];
};
export type TexasHoldemResult =
  | { type: 'completed'; winner: PokerSeat; handsPlayed: number; finalStacks: PokerPayout[] }
  | { type: 'aborted'; reason: 'disconnect' | 'leave' | 'restart_timeout' };

const singleTableBlindSchedule = 'single-table-v1';

export type TexasHoldemState = {
  kind: 'texas-holdem';
  phase: PokerPhase;
  playerCount: number;
  handNumber: number;
  blindSchedule?: typeof singleTableBlindSchedule;
  players: PokerPlayer[];
  deck: PokerCard[];
  communityCards: PokerCard[];
  dealerSeat: PokerSeat;
  smallBlindSeat: PokerSeat;
  bigBlindSeat: PokerSeat;
  turn: PokerSeat | null;
  currentBet: number;
  minRaise: number;
  pot: number;
  nextHandReadySeats: PokerSeat[];
  actionSequence: number;
  actionHistory: PokerActionEvent[];
  lastHandResult: TexasHoldemHandResult | null;
  result: TexasHoldemResult | null;
};
export type TexasHoldemPlayerView = Omit<PokerPlayer, 'holeCards'> & {
  holeCards: PokerCard[] | null;
  holeCardCount: number;
  availableActions: PokerActionType[];
  toCall: number;
  minimumWager: number | null;
  maximumWager: number | null;
  readyForNextHand: boolean;
};
export type TexasHoldemView = Omit<TexasHoldemState, 'deck' | 'players'> & { mySeat: PokerSeat; players: TexasHoldemPlayerView[] };
export type TexasHoldemInitialOptions = { seats: PokerSeat[]; dealerSeat?: PokerSeat; rng?: () => number };

export const TEXAS_HOLDEM_STARTING_STACK = 1_000;
export const TEXAS_HOLDEM_SMALL_BLIND = 10;
export const TEXAS_HOLDEM_BIG_BLIND = 20;

export const TEXAS_HOLDEM_HANDS_PER_BLIND_LEVEL = 8;
const singleTableBlindLevels = [
  [TEXAS_HOLDEM_SMALL_BLIND, TEXAS_HOLDEM_BIG_BLIND],
  [15, 30], [25, 50], [40, 80], [60, 120], [100, 200], [150, 300],
  [250, 500], [400, 800], [600, 1_200], [1_000, 2_000], [2_000, 4_000], [4_000, 8_000],
] as const;

export function texasHoldemBlinds(state: Pick<TexasHoldemState, 'blindSchedule' | 'handNumber'>) {
  if (!state.blindSchedule) {
    return { small: TEXAS_HOLDEM_SMALL_BLIND, big: TEXAS_HOLDEM_BIG_BLIND, nextIncreaseHand: null };
  }
  const lastLevel = singleTableBlindLevels.length - 1;
  const level = Math.min(lastLevel, Math.floor((state.handNumber - 1) / TEXAS_HOLDEM_HANDS_PER_BLIND_LEVEL));
  const [small, big] = singleTableBlindLevels[level]!;
  return { small, big, nextIncreaseHand: level < lastLevel ? (level + 1) * TEXAS_HOLDEM_HANDS_PER_BLIND_LEVEL + 1 : null };
}

export function pokerSeatDistance(from: number, to: number): number {
  const capacity = TEXAS_HOLDEM_SEATS.length;
  return (to - from + capacity) % capacity;
}

export function splitPokerPot(pot: PokerPotResult, dealerSeat: PokerSeat): PokerPayout[] {
  const ordered = [...pot.winners].sort((left, right) =>
    pokerSeatDistance(dealerSeat, left) - pokerSeatDistance(dealerSeat, right));
  if (ordered[0] === dealerSeat) ordered.push(ordered.shift()!);
  const each = Math.floor(pot.amount / ordered.length);
  const remainder = pot.amount % ordered.length;
  return ordered.map((seat, index) => ({ seat, amount: each + Number(index < remainder) }));
}

const suits: PokerSuit[] = ['S', 'H', 'D', 'C'];
const categories: Record<PokerHandCategory, string> = {
  'high-card': '高牌', pair: '一对', 'two-pair': '两对', 'three-of-a-kind': '三条', straight: '顺子', flush: '同花',
  'full-house': '葫芦', 'four-of-a-kind': '四条', 'straight-flush': '同花顺',
};

function nextSeat(players: readonly PokerPlayer[], seat: PokerSeat): PokerSeat {
  const index = players.findIndex((player) => player.seat === seat);
  if (index < 0) throw new Error('seat is not in poker table');
  return players[(index + 1) % players.length]!.seat;
}

function nextLiveSeat(players: readonly PokerPlayer[], seat: PokerSeat): PokerSeat {
  let candidate = seat;
  for (let index = 0; index < players.length; index += 1) {
    candidate = nextSeat(players, candidate);
    if (!players.find((player) => player.seat === candidate)!.eliminated) return candidate;
  }
  throw new Error('poker table has no next live seat');
}

function clockwiseSeats(state: TexasHoldemState): PokerSeat[] {
  const ordered: PokerSeat[] = [];
  let current = state.dealerSeat;
  for (let index = 0; index < state.players.length; index += 1) {
    ordered.push(current);
    current = nextSeat(state.players, current);
  }
  return ordered;
}

function activePlayers(state: TexasHoldemState): PokerPlayer[] {
  return state.players.filter((player) => !player.eliminated && !player.folded && !player.allIn);
}

function remainingPlayers(state: TexasHoldemState): PokerPlayer[] {
  return state.players.filter((player) => !player.eliminated && !player.folded);
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.max(0, Math.min(0.999999999, rng())) * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex]!, result[index]!];
  }
  return result;
}

export function createPokerDeck(): PokerCard[] {
  return suits.flatMap((suit, suitIndex) => Array.from({ length: 13 }, (_, index) => ({ id: suitIndex * 13 + index, suit, rank: index + 2 })));
}

function draw(deck: PokerCard[]): PokerCard {
  const card = deck.pop();
  if (!card) throw new Error('poker deck exhausted');
  return card;
}

function dealBoardCard(deck: PokerCard[], communityCards: PokerCard[]): void { draw(deck); communityCards.push(draw(deck)); }
function dealFlop(deck: PokerCard[], communityCards: PokerCard[]): void { draw(deck); communityCards.push(draw(deck), draw(deck), draw(deck)); }

function cloneState(state: TexasHoldemState): TexasHoldemState {
  return {
    ...state,
    deck: [...state.deck],
    communityCards: [...state.communityCards],
    players: state.players.map((player) => ({ ...player, holeCards: [...player.holeCards] })),
    nextHandReadySeats: [...state.nextHandReadySeats],
    lastHandResult: state.lastHandResult ? JSON.parse(JSON.stringify(state.lastHandResult)) as TexasHoldemHandResult : null,
    result: state.result ? JSON.parse(JSON.stringify(state.result)) as TexasHoldemResult : null,
  };
}

function playerFor(state: TexasHoldemState, seat: PokerSeat): PokerPlayer | undefined { return state.players.find((player) => player.seat === seat); }
function updatePot(state: TexasHoldemState): void { state.pot = state.players.reduce((sum, player) => sum + player.totalCommitted, 0); }

export function buildTexasHoldemPots(players: readonly Pick<PokerPlayer, 'seat' | 'folded' | 'totalCommitted'>[]): PokerPot[] {
  const levels = [...new Set(players.map((player) => player.totalCommitted).filter((value) => value > 0))].sort((a, b) => a - b);
  const pots: PokerPot[] = [];
  let previous = 0;
  for (const level of levels) {
    const contributors = players.filter((player) => player.totalCommitted >= level).length;
    const amount = (level - previous) * contributors;
    const eligibleSeats = players.filter((player) => !player.folded && player.totalCommitted >= level).map((player) => player.seat);
    if (amount > 0 && eligibleSeats.length > 0) {
      const last = pots.at(-1);
      if (last && last.eligibleSeats.length === eligibleSeats.length && last.eligibleSeats.every((seat, index) => seat === eligibleSeats[index])) {
        last.amount += amount;
      } else {
        pots.push({ amount, eligibleSeats });
      }
    } else if (amount > 0 && pots.length > 0) {
      // A contribution layer containing only folded players is dead money. It
      // belongs to the nearest lower pot instead of disappearing from play.
      pots[pots.length - 1]!.amount += amount;
    } else if (amount > 0) {
      const remainingSeats = players.filter((player) => !player.folded).map((player) => player.seat);
      if (remainingSeats.length > 0) pots.push({ amount, eligibleSeats: remainingSeats });
    }
    previous = level;
  }
  return pots;
}

export function comparePokerHands(left: PokerHandValue, right: PokerHandValue): number {
  const categoryOrder: PokerHandCategory[] = ['high-card', 'pair', 'two-pair', 'three-of-a-kind', 'straight', 'flush', 'full-house', 'four-of-a-kind', 'straight-flush'];
  const categoryDifference = categoryOrder.indexOf(left.category) - categoryOrder.indexOf(right.category);
  if (categoryDifference !== 0) return categoryDifference;
  for (let index = 0; index < Math.max(left.tiebreakers.length, right.tiebreakers.length); index += 1) {
    const difference = (left.tiebreakers[index] ?? 0) - (right.tiebreakers[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function evaluateFive(cards: readonly PokerCard[]): PokerHandValue {
  const ranks = cards.map((card) => card.rank).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort((left, right) => right[1] - left[1] || right[0] - left[0]);
  const flush = cards.every((card) => card.suit === cards[0]!.suit);
  const uniqueRanks = [...new Set(ranks)];
  const straightHigh = uniqueRanks.length === 5
    ? uniqueRanks[0] === 14 && uniqueRanks[1] === 5 && uniqueRanks[2] === 4 && uniqueRanks[3] === 3 && uniqueRanks[4] === 2
      ? 5
      : uniqueRanks.every((rank, index) => index === 0 || uniqueRanks[index - 1]! - rank === 1) ? uniqueRanks[0]! : 0
    : 0;
  const bestFive = [...cards];
  if (flush && straightHigh) return { category: 'straight-flush', tiebreakers: [straightHigh], label: categories['straight-flush'], bestFive };
  if (groups[0]![1] === 4) return { category: 'four-of-a-kind', tiebreakers: [groups[0]![0], groups[1]![0]], label: categories['four-of-a-kind'], bestFive };
  if (groups[0]![1] === 3 && groups[1]![1] === 2) return { category: 'full-house', tiebreakers: [groups[0]![0], groups[1]![0]], label: categories['full-house'], bestFive };
  if (flush) return { category: 'flush', tiebreakers: ranks, label: categories.flush, bestFive };
  if (straightHigh) return { category: 'straight', tiebreakers: [straightHigh], label: categories.straight, bestFive };
  if (groups[0]![1] === 3) return { category: 'three-of-a-kind', tiebreakers: [groups[0]![0], ...groups.slice(1).map((group) => group[0]).sort((a, b) => b - a)], label: categories['three-of-a-kind'], bestFive };
  if (groups[0]![1] === 2 && groups[1]![1] === 2) return { category: 'two-pair', tiebreakers: [Math.max(groups[0]![0], groups[1]![0]), Math.min(groups[0]![0], groups[1]![0]), groups[2]![0]], label: categories['two-pair'], bestFive };
  if (groups[0]![1] === 2) return { category: 'pair', tiebreakers: [groups[0]![0], ...groups.slice(1).map((group) => group[0]).sort((a, b) => b - a)], label: categories.pair, bestFive };
  return { category: 'high-card', tiebreakers: ranks, label: categories['high-card'], bestFive };
}

export function evaluatePokerHand(cards: readonly PokerCard[]): PokerHandValue {
  if (cards.length < 5 || cards.length > 7) throw new Error('poker hand must contain 5 to 7 cards');
  let best: PokerHandValue | null = null;
  for (let a = 0; a < cards.length - 4; a += 1) for (let b = a + 1; b < cards.length - 3; b += 1) for (let c = b + 1; c < cards.length - 2; c += 1) for (let d = c + 1; d < cards.length - 1; d += 1) for (let e = d + 1; e < cards.length; e += 1) {
    const value = evaluateFive([cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!]);
    if (!best || comparePokerHands(value, best) > 0) best = value;
  }
  return best!;
}

function finishWithWinners(state: TexasHoldemState, potResults: PokerPotResult[], reason: 'showdown' | 'fold', hands: PokerShowdownHand[]): TexasHoldemState {
  const payouts = new Map<PokerSeat, number>();
  for (const pot of potResults) {
    for (const { seat, amount } of splitPokerPot(pot, state.dealerSeat)) {
      if (amount > 0) payouts.set(seat, (payouts.get(seat) ?? 0) + amount);
    }
  }
  const nextPlayers = state.players.map((player) => {
    const stack = player.stack + (payouts.get(player.seat) ?? 0);
    return { ...player, stack, eliminated: stack === 0 };
  });
  const payoutList = [...payouts.entries()].map(([seat, amount]) => ({ seat, amount }));
  const handResult: TexasHoldemHandResult = {
    handNumber: state.handNumber,
    reason,
    winners: [...new Set(payoutList.map((item) => item.seat))],
    payouts: payoutList,
    pots: potResults,
    hands,
  };
  const survivors = nextPlayers.filter((player) => !player.eliminated);
  if (survivors.length === 1) {
    return {
      ...state,
      players: nextPlayers,
      phase: 'finished',
      turn: null,
      nextHandReadySeats: [],
      lastHandResult: handResult,
      result: { type: 'completed', winner: survivors[0]!.seat, handsPlayed: state.handNumber, finalStacks: nextPlayers.map((player) => ({ seat: player.seat, amount: player.stack })) },
    };
  }
  return { ...state, players: nextPlayers, phase: 'hand-complete', turn: null, nextHandReadySeats: [], lastHandResult: handResult, result: null };
}

function returnUncalledWager(state: TexasHoldemState): TexasHoldemState {
  const [highest, second] = [...state.players].sort((left, right) => right.totalCommitted - left.totalCommitted);
  if (!highest || !second || highest.folded || highest.totalCommitted === second.totalCommitted) return state;
  const excess = highest.totalCommitted - second.totalCommitted;
  return {
    ...state,
    pot: state.pot - excess,
    players: state.players.map((player) => player.seat !== highest.seat ? player : {
      ...player,
      totalCommitted: player.totalCommitted - excess,
      streetCommitted: Math.max(0, player.streetCommitted - excess),
      stack: player.stack + excess,
      allIn: false,
    }),
  };
}

function finishByFold(state: TexasHoldemState): TexasHoldemState {
  state = returnUncalledWager(state);
  const winner = remainingPlayers(state)[0];
  if (!winner) throw new Error('fold must leave one player');
  const pots = buildTexasHoldemPots(state.players).map((pot) => ({ ...pot, winners: [winner.seat] }));
  return finishWithWinners(state, pots, 'fold', []);
}

function finishByShowdown(state: TexasHoldemState): TexasHoldemState {
  state = returnUncalledWager(state);
  const remaining = remainingPlayers(state);
  const values = new Map<PokerSeat, PokerHandValue>();
  for (const player of remaining) values.set(player.seat, evaluatePokerHand([...player.holeCards, ...state.communityCards]));
  const pots = buildTexasHoldemPots(state.players).map((pot) => {
    const eligible = pot.eligibleSeats.filter((seat) => values.has(seat));
    const best = eligible.map((seat) => values.get(seat)!).reduce((left, right) => comparePokerHands(left, right) >= 0 ? left : right);
    return { ...pot, winners: eligible.filter((seat) => comparePokerHands(values.get(seat)!, best) === 0) };
  });
  return finishWithWinners(state, pots, 'showdown', [...values.entries()].map(([seat, value]) => ({ seat, value })));
}

function nextStreet(state: TexasHoldemState): TexasHoldemState {
  const next = cloneState(state);
  if (next.phase === 'preflop') { next.phase = 'flop'; dealFlop(next.deck, next.communityCards); }
  else if (next.phase === 'flop') { next.phase = 'turn'; dealBoardCard(next.deck, next.communityCards); }
  else if (next.phase === 'turn') { next.phase = 'river'; dealBoardCard(next.deck, next.communityCards); }
  else { return finishByShowdown(next); }
  next.currentBet = 0;
  next.minRaise = texasHoldemBlinds(next).big;
  next.players = next.players.map((player) => ({ ...player, streetCommitted: 0, actedThisRound: false }));
  const first = clockwiseSeats(next).slice(1).find((seat) => {
    const player = playerFor(next, seat);
    return player && !player.eliminated && !player.folded && !player.allIn;
  });
  next.turn = first ?? null;
  return next;
}

function continueAfterAction(state: TexasHoldemState): TexasHoldemState {
  const remaining = remainingPlayers(state);
  if (remaining.length === 1) return finishByFold(state);
  const active = remaining.filter((player) => !player.allIn);
  if (active.length <= 1) {
    const player = active[0];
    if (!player) return runOutBoard(state);
    const highestCommitment = Math.max(...remaining.map((item) => item.streetCommitted));
    if (player.streetCommitted === highestCommitment) return runOutBoard(state);
    // With no second player left to bet, a short blind only needs to be matched at its actual amount.
    return { ...state, turn: player.seat, currentBet: highestCommitment };
  }
  const complete = active.every((player) => player.actedThisRound && player.streetCommitted === state.currentBet);
  return complete ? nextStreet(state) : state;
}

function runOutBoard(state: TexasHoldemState): TexasHoldemState {
  let runout = state;
  while (runout.communityCards.length < 5) runout = nextStreet(runout);
  return finishByShowdown(runout);
}

function postBlind(player: PokerPlayer, blind: number): void {
  const amount = Math.min(player.stack, blind);
  player.stack -= amount;
  player.streetCommitted = amount;
  player.totalCommitted = amount;
  player.allIn = player.stack === 0;
}

function beginHand(state: TexasHoldemState, dealerSeat: PokerSeat, rng: () => number): TexasHoldemState {
  const { small, big } = texasHoldemBlinds(state);
  const deck = shuffle(createPokerDeck(), rng);
  const players = state.players.map((player) => ({
    ...player,
    holeCards: [] as PokerCard[],
    folded: player.eliminated,
    allIn: false,
    totalCommitted: 0,
    streetCommitted: 0,
    actedThisRound: false,
  }));
  const liveCount = players.filter((player) => !player.eliminated).length;
  for (let round = 0; round < 2; round += 1) {
    let seat = dealerSeat;
    for (let index = 0; index < liveCount; index += 1) {
      seat = nextLiveSeat(players, seat);
      players.find((player) => player.seat === seat)!.holeCards.push(draw(deck));
    }
  }
  const smallBlindSeat = liveCount === 2 ? dealerSeat : nextLiveSeat(players, dealerSeat);
  const bigBlindSeat = nextLiveSeat(players, smallBlindSeat);
  postBlind(players.find((player) => player.seat === smallBlindSeat)!, small);
  postBlind(players.find((player) => player.seat === bigBlindSeat)!, big);
  const next: TexasHoldemState = {
    ...state,
    phase: 'preflop',
    players,
    deck,
    communityCards: [],
    dealerSeat,
    smallBlindSeat,
    bigBlindSeat,
    turn: null,
    currentBet: big,
    minRaise: big,
    pot: 0,
    nextHandReadySeats: [],
    actionHistory: [],
    lastHandResult: null,
    result: null,
  };
  updatePot(next);
  const actionStart = liveCount === 2 ? dealerSeat : bigBlindSeat;
  let candidate = actionStart;
  for (let index = 0; index < players.length; index += 1) {
    if (index > 0 || liveCount !== 2) candidate = nextSeat(players, candidate);
    const player = playerFor(next, candidate);
    if (player && !player.eliminated && !player.folded && !player.allIn) { next.turn = candidate; break; }
  }
  return continueAfterAction(next);
}

export function createTexasHoldemState(options: TexasHoldemInitialOptions): TexasHoldemState {
  if (options.seats.length < 2 || options.seats.length > TEXAS_HOLDEM_SEATS.length || new Set(options.seats).size !== options.seats.length
    || !options.seats.every((seat) => TEXAS_HOLDEM_SEATS.includes(seat))) throw new Error('Texas Holdem requires 2 to 8 unique seats');
  const seats = [...options.seats].sort((a, b) => a - b);
  const rng = options.rng ?? Math.random;
  const dealerSeat = options.dealerSeat ?? seats[Math.floor(Math.max(0, Math.min(0.999999999, rng())) * seats.length)]!;
  if (!seats.includes(dealerSeat)) throw new Error('dealer seat must be seated');
  const players: PokerPlayer[] = seats.map((seat) => ({ seat, stack: TEXAS_HOLDEM_STARTING_STACK, holeCards: [], folded: false, allIn: false, eliminated: false, totalCommitted: 0, streetCommitted: 0, actedThisRound: false }));
  const empty: TexasHoldemState = {
    kind: 'texas-holdem', phase: 'preflop', playerCount: seats.length, handNumber: 1, blindSchedule: singleTableBlindSchedule, players, deck: [], communityCards: [], dealerSeat,
    smallBlindSeat: dealerSeat, bigBlindSeat: dealerSeat, turn: null, currentBet: TEXAS_HOLDEM_BIG_BLIND, minRaise: TEXAS_HOLDEM_BIG_BLIND,
    pot: 0, nextHandReadySeats: [], actionSequence: 0, actionHistory: [], lastHandResult: null, result: null,
  };
  return beginHand(empty, dealerSeat, rng);
}

export function startNextTexasHoldemHand(state: TexasHoldemState, rng: () => number = Math.random): TexasHoldemState {
  if (state.phase !== 'hand-complete') throw new Error('next poker hand requires a completed hand');
  if (state.players.filter((player) => !player.eliminated).length < 2) throw new Error('next poker hand requires two live players');
  return beginHand({ ...cloneState(state), handNumber: state.handNumber + 1 }, nextLiveSeat(state.players, state.dealerSeat), rng);
}

function recordAction(previous: TexasHoldemState, next: TexasHoldemState, actor: PokerSeat, action: TexasHoldemAction, added = 0): TexasHoldemState {
  const sequence = previous.actionSequence + 1;
  const event = { sequence, handNumber: previous.handNumber, street: previous.phase, actor, action: { ...action }, added };
  return { ...next, actionSequence: sequence, actionHistory: [...next.actionHistory.slice(-23), event] };
}

export function applyTexasHoldemAction(state: TexasHoldemState, actor: PokerSeat, action: TexasHoldemAction, rng: () => number = Math.random): ApplyResult<TexasHoldemState> {
  if (state.phase === 'finished') return ruleError('GAME_FINISHED', '整局已经结束');
  const player = playerFor(state, actor);
  if (!player) return ruleError('INVALID_SEAT', '玩家座位不存在');
  if (action.type === 'readyNextHand') {
    if (state.phase !== 'hand-complete') return ruleError('HAND_NOT_COMPLETE', '本手尚未结束');
    if (player.eliminated) return ruleError('PLAYER_ELIMINATED', '你已淘汰，无需确认下一手');
    if (state.nextHandReadySeats.includes(actor)) return ruleError('ALREADY_READY', '你已经确认下一手');
    const next = cloneState(state);
    next.nextHandReadySeats = [...next.nextHandReadySeats, actor].sort((left, right) => left - right);
    const liveSeats = next.players.filter((item) => !item.eliminated).map((item) => item.seat);
    const advanced = liveSeats.every((seat) => next.nextHandReadySeats.includes(seat)) ? startNextTexasHoldemHand(next, rng) : next;
    return { ok: true, state: recordAction(state, advanced, actor, action) };
  }
  if (state.phase === 'hand-complete') return ruleError('HAND_COMPLETE', '本手已经结束，请确认下一手');
  if (action.type === 'resign') action = { type: 'fold' };
  if (actor !== state.turn) return ruleError('NOT_YOUR_TURN', '还没轮到你行动');
  if (player.eliminated || player.folded || player.allIn) return ruleError('PLAYER_INACTIVE', '你已经不能继续下注');
  const next = cloneState(state);
  const current = playerFor(next, actor)!;
  const toCall = Math.max(0, next.currentBet - current.streetCommitted);
  if (action.type === 'fold') current.folded = true;
  else if (action.type === 'check') {
    if (toCall !== 0) return ruleError('CHECK_NOT_ALLOWED', '当前有需要跟注的金额');
    current.actedThisRound = true;
  } else if (action.type === 'call') {
    if (toCall === 0) return ruleError('CALL_NOT_NEEDED', '当前无需跟注');
    if (current.stack < toCall) return ruleError('INSUFFICIENT_STACK', '筹码不足，请选择 all-in');
    current.stack -= toCall;
    current.streetCommitted += toCall;
    current.totalCommitted += toCall;
    current.actedThisRound = true;
    current.allIn = current.stack === 0;
  } else if (action.type === 'allIn' || action.type === 'bet' || action.type === 'raise') {
    const target = action.type === 'allIn' ? current.streetCommitted + current.stack : (action as { type: 'bet' | 'raise'; amount: number }).amount;
    if (!Number.isInteger(target) || target <= current.streetCommitted || target > current.streetCommitted + current.stack) return ruleError('INVALID_WAGER', '下注金额不合法');
    if (current.actedThisRound && target > next.currentBet) return ruleError('RAISE_NOT_REOPENED', '短全押没有重新开放加注');
    if (target > next.currentBet && activePlayers(next).length < 2) return ruleError('NO_OPPONENT_CAN_CALL', '对手已全下，只能回应现有下注');
    const increase = target - next.currentBet;
    const fullRaise = increase >= next.minRaise;
    if (action.type === 'bet' && next.currentBet !== 0) return ruleError('BET_NOT_ALLOWED', '当前已有下注，请使用加注');
    if (action.type === 'raise' && next.currentBet === 0) return ruleError('RAISE_NOT_ALLOWED', '当前没有下注，请使用 bet');
    if (action.type !== 'allIn' && target <= next.currentBet) return ruleError('WAGER_MUST_RAISE', '加注后金额必须高于当前下注');
    if (!fullRaise && target < current.streetCommitted + current.stack) return ruleError('MIN_RAISE', '加注幅度不足，除非直接 all-in');
    const added = target - current.streetCommitted;
    current.stack -= added;
    current.streetCommitted = target;
    current.totalCommitted += added;
    current.allIn = current.stack === 0;
    current.actedThisRound = true;
    if (target > next.currentBet) {
      const previousBet = next.currentBet;
      next.currentBet = target;
      if (fullRaise) {
        next.minRaise = target - previousBet;
        next.players = next.players.map((item) => item.seat === actor || item.eliminated || item.folded || item.allIn ? item : { ...item, actedThisRound: false });
      }
    }
  }
  updatePot(next);
  let candidateSeat = next.turn ?? actor;
  next.turn = null;
  for (let index = 0; index < next.players.length; index += 1) {
    candidateSeat = nextSeat(next.players, candidateSeat);
    const candidate = playerFor(next, candidateSeat);
    if (candidate && !candidate.eliminated && !candidate.folded && !candidate.allIn && (!candidate.actedThisRound || candidate.streetCommitted !== next.currentBet)) {
      next.turn = candidateSeat;
      break;
    }
  }
  const advanced = continueAfterAction(next);
  if (!['hand-complete', 'finished'].includes(advanced.phase) && advanced.turn === null) return ruleError('TURN_ERROR', '无法找到下一位行动玩家');
  return { ok: true, state: recordAction(state, advanced, actor, action, current.totalCommitted - player.totalCommitted) };
}

function visibleActions(state: TexasHoldemState, player: PokerPlayer): { actions: PokerActionType[]; toCall: number; minimumWager: number | null; maximumWager: number | null } {
  if (state.phase === 'hand-complete') {
    return { actions: !player.eliminated && !state.nextHandReadySeats.includes(player.seat) ? ['readyNextHand'] : [], toCall: 0, minimumWager: null, maximumWager: null };
  }
  if (state.phase === 'finished' || state.turn !== player.seat || player.eliminated || player.folded || player.allIn) return { actions: [], toCall: 0, minimumWager: null, maximumWager: null };
  const toCall = Math.max(0, state.currentBet - player.streetCommitted);
  const max = player.streetCommitted + player.stack;
  const canIncrease = !player.actedThisRound && activePlayers(state).length > 1;
  const actions: PokerActionType[] = ['fold'];
  if (canIncrease || max <= state.currentBet) actions.push('allIn');
  if (toCall === 0) actions.push('check');
  else if (player.stack >= toCall) actions.push('call');
  const minimum = state.currentBet === 0 ? state.minRaise : state.currentBet + state.minRaise;
  if (canIncrease && max > state.currentBet && max >= minimum) actions.push(state.currentBet === 0 ? 'bet' : 'raise');
  return { actions, toCall, minimumWager: actions.includes('bet') || actions.includes('raise') ? minimum : null, maximumWager: max };
}

type LegacyCompletedResult = {
  type: 'completed'; reason: 'showdown' | 'fold'; winners: PokerSeat[]; payouts: PokerPayout[]; pots: PokerPotResult[];
  hands: Array<{ seat: PokerSeat; value: Omit<PokerHandValue, 'bestFive'> & { bestFive?: PokerCard[] } }>;
};

function deserializeTexasHoldemState(serialized: string): TexasHoldemState {
  const raw = JSON.parse(serialized) as Partial<TexasHoldemState> & {
    players: Array<Partial<PokerPlayer> & Pick<PokerPlayer, 'seat' | 'stack' | 'holeCards'>>;
    result?: TexasHoldemResult | LegacyCompletedResult | null;
  };
  if (raw.blindSchedule !== undefined) {
    if (raw.blindSchedule !== singleTableBlindSchedule) throw new Error('unsupported poker blind schedule');
    if (typeof raw.handNumber !== 'number' || !Number.isSafeInteger(raw.handNumber) || raw.handNumber < 1) {
      throw new Error('invalid hand number for poker blind schedule');
    }
  }
  const players = raw.players.map((player) => ({ ...player, eliminated: player.eliminated ?? player.stack === 0 })) as PokerPlayer[];
  let lastHandResult = raw.lastHandResult ?? null;
  let result = raw.result as TexasHoldemResult | null ?? null;
  if (!lastHandResult && raw.result?.type === 'completed' && 'reason' in raw.result) {
    const legacy = raw.result;
    lastHandResult = {
      handNumber: raw.handNumber ?? 1,
      reason: legacy.reason,
      winners: legacy.winners,
      payouts: legacy.payouts,
      pots: legacy.pots,
      hands: legacy.hands.map((hand) => ({
        seat: hand.seat,
        value: hand.value.bestFive
          ? hand.value as PokerHandValue
          : evaluatePokerHand([...(players.find((player) => player.seat === hand.seat)?.holeCards ?? []), ...(raw.communityCards ?? [])]),
      })),
    };
    const winner = legacy.winners[0] ?? players.slice().sort((left, right) => right.stack - left.stack)[0]!.seat;
    result = { type: 'completed', winner, handsPlayed: raw.handNumber ?? 1, finalStacks: players.map((player) => ({ seat: player.seat, amount: player.stack })) };
  }
  return {
    ...(raw as TexasHoldemState),
    handNumber: raw.handNumber ?? 1,
    players,
    nextHandReadySeats: raw.nextHandReadySeats ?? [],
    actionSequence: raw.actionSequence ?? 0,
    actionHistory: raw.actionHistory ?? [],
    lastHandResult,
    result,
  };
}

export const texasHoldemDefinition: GameDefinition<TexasHoldemState, TexasHoldemAction, TexasHoldemView, TexasHoldemInitialOptions, PokerSeat, TexasHoldemResult> = {
  id: 'texas-holdem',
  stateSchemaVersion: 4,
  initialize: (options) => createTexasHoldemState(options),
  validateAction: (input) => {
    if (isExactObject(input, ['type']) && ['fold', 'check', 'call', 'allIn', 'readyNextHand', 'resign'].includes(String(input.type))) return { ok: true, action: { type: input.type as 'fold' | 'check' | 'call' | 'allIn' | 'readyNextHand' | 'resign' } };
    if (isExactObject(input, ['type', 'amount']) && (input.type === 'bet' || input.type === 'raise') && Number.isInteger(input.amount) && (input.amount as number) >= 1) return { ok: true, action: { type: input.type, amount: input.amount as number } };
    return { ok: false, message: '德州扑克操作格式不合法' };
  },
  advance: (state, actor, action) => applyTexasHoldemAction(state, actor, action),
  viewFor: (state, viewer) => {
    const current = playerFor(state, viewer);
    if (!current) throw new Error('viewer is not seated');
    const { deck: _deck, ...visibleState } = state;
    void _deck;
    const showdownSeats = new Set(state.lastHandResult?.reason === 'showdown' ? state.lastHandResult.hands.map((hand) => hand.seat) : []);
    return {
      ...visibleState,
      mySeat: viewer,
      players: state.players.map((player) => {
        const reveal = player.seat === viewer || (['hand-complete', 'finished'].includes(state.phase) && showdownSeats.has(player.seat));
        const actionHints = visibleActions(state, player);
        return {
          ...player,
          holeCards: reveal ? [...player.holeCards] : null,
          holeCardCount: player.eliminated ? 0 : 2,
          availableActions: actionHints.actions,
          toCall: actionHints.toCall,
          minimumWager: actionHints.minimumWager,
          maximumWager: actionHints.maximumWager,
          readyForNextHand: state.nextHandReadySeats.includes(player.seat),
        };
      }),
    } as TexasHoldemView;
  },
  result: (state) => state.result,
  serialize: (state) => JSON.stringify(state),
  deserialize: deserializeTexasHoldemState,
};
