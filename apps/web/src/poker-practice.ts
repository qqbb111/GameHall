import { createTexasHoldemState, texasHoldemDefinition, TEXAS_HOLDEM_SEATS, type PokerCard, type PokerLevel, type PokerSeat, type TexasHoldemState } from '@gamehall/game-core';
import type { PokerDifficulty } from './poker-labels';

export const pokerPracticeKey = 'gamehall:texas-holdem:practice:v1';
const pokerPracticeBackupKey = `${pokerPracticeKey}:backup`;
const difficulties: PokerDifficulty[] = ['easy', 'normal', 'hard', 'mixed'];
const possibleLevels: PokerLevel[] = ['easy', 'normal', 'hard'];
export const pokerPracticeCounts = TEXAS_HOLDEM_SEATS.filter((seat): seat is Exclude<PokerSeat, 0> => seat !== 0);
export type PokerPracticeConfig = { count: typeof pokerPracticeCounts[number]; difficulty: PokerDifficulty; advice: boolean; botLevels?: PokerLevel[] | undefined };
export type PokerPracticeMatch = { version: 1; revision: number; config: PokerPracticeConfig; state: TexasHoldemState };
export const defaultPokerConfig: PokerPracticeConfig = { count: 3, difficulty: 'normal', advice: false };

export function createPokerPractice(config: PokerPracticeConfig = defaultPokerConfig, rng?: () => number): PokerPracticeMatch {
  const seats = TEXAS_HOLDEM_SEATS.slice(0, config.count + 1);
  return { version: 1, revision: 1, config, state: createTexasHoldemState({ seats, dealerSeat: seats[Math.max(0, seats.length - 3)]!, ...(rng ? { rng } : {}) }) };
}

export function practiceBotLevel({ difficulty, botLevels }: PokerPracticeConfig, seat: PokerSeat): PokerLevel {
  const configured = botLevels?.[seat - 1];
  if (configured) return configured;
  return difficulty === 'mixed' ? possibleLevels[(seat - 1) % possibleLevels.length] ?? 'normal' : difficulty;
}

export function samePracticeBots(saved: PokerPracticeConfig, selected: PokerPracticeConfig): boolean {
  return saved.count === selected.count && pokerPracticeCounts.slice(0, selected.count).every(seat =>
    practiceBotLevel(saved, seat) === practiceBotLevel(selected, seat));
}

function validCard(card: PokerCard): boolean {
  return Number.isInteger(card.id) && card.id >= 0 && card.id < 52
    && card.suit === ['S', 'H', 'D', 'C'][Math.floor(card.id / 13)] && card.rank === card.id % 13 + 2;
}

function validSettlement(state: TexasHoldemState, seated: PokerSeat[]): boolean {
  const hand = state.lastHandResult;
  if (!hand || hand.handNumber !== state.handNumber || !['fold', 'showdown'].includes(hand.reason)) return false;
  const validSeats = (seats: PokerSeat[]) => seats.length > 0 && new Set(seats).size === seats.length && seats.every((seat) => seated.includes(seat));
  const validAmount = (amount: number) => Number.isSafeInteger(amount) && amount > 0;
  if (!validSeats(hand.winners)
    || !hand.payouts.every(({ seat, amount }) => hand.winners.includes(seat) && validAmount(amount))
    || hand.payouts.reduce((sum, { amount }) => sum + amount, 0) !== state.pot
    || !hand.pots.every(({ amount, eligibleSeats, winners }) => validAmount(amount) && validSeats(eligibleSeats)
      && validSeats(winners) && winners.every((seat) => eligibleSeats.includes(seat)))
    || hand.pots.reduce((sum, { amount }) => sum + amount, 0) !== state.pot) return false;
  if (hand.reason === 'fold' ? hand.hands.length !== 0 : state.communityCards.length !== 5 || hand.hands.length < 2
    || !hand.hands.every(({ seat, value }) => seated.includes(seat) && typeof value.label === 'string'
      && value.tiebreakers.every((rank) => Number.isInteger(rank) && rank >= 2 && rank <= 14)
      && value.bestFive.length === 5 && value.bestFive.every(validCard))) return false;
  if (state.phase === 'hand-complete') return state.result === null;
  const result = state.result;
  return result?.type === 'completed' && result.handsPlayed === state.handNumber && seated.includes(result.winner)
    && result.finalStacks.length === seated.length && result.finalStacks.every(({ seat, amount }) => state.players.some((player) => player.seat === seat && player.stack === amount));
}

function parsePokerPractice(raw: string | null): PokerPracticeMatch | null {
  try {
    if (!raw) return null;
    const match = JSON.parse(raw) as PokerPracticeMatch;
    if (match.version !== 1 || !Number.isSafeInteger(match.revision) || match.revision < 1 || !pokerPracticeCounts.includes(match.config.count)
      || !difficulties.includes(match.config.difficulty) || typeof match.config.advice !== 'boolean' || match.state.kind !== 'texas-holdem') return null;
    const levels = match.config.botLevels;
    if (levels !== undefined && (!Array.isArray(levels) || levels.length !== match.config.count || !levels.every((level) => possibleLevels.includes(level)))) return null;
    const state = texasHoldemDefinition.deserialize(JSON.stringify(match.state));
    const seated = state.players.map(({ seat }) => seat);
    if (seated.length !== match.config.count + 1 || seated.some((seat, index) => seat !== index) || state.playerCount !== seated.length
      || !['preflop', 'flop', 'turn', 'river', 'hand-complete', 'finished'].includes(state.phase)
      || (state.turn !== null && !seated.includes(state.turn)) || !seated.includes(state.dealerSeat)
      || !seated.includes(state.smallBlindSeat) || !seated.includes(state.bigBlindSeat) || state.smallBlindSeat === state.bigBlindSeat
      || !Number.isSafeInteger(state.handNumber) || state.handNumber < 1 || !Number.isSafeInteger(state.actionSequence) || state.actionSequence < 0
      || !Number.isSafeInteger(state.currentBet) || state.currentBet < 0 || !Number.isSafeInteger(state.minRaise) || state.minRaise < 1
      || !Array.isArray(state.nextHandReadySeats) || state.nextHandReadySeats.some((seat) => !seated.includes(seat))
      || !Array.isArray(state.actionHistory) || state.actionHistory.some((event) => !seated.includes(event.actor) || !texasHoldemDefinition.validateAction(event.action).ok)
      || state.players.some((player) => [player.stack, player.streetCommitted, player.totalCommitted].some((chips) => !Number.isSafeInteger(chips) || chips < 0))) return null;
    const settled = state.phase === 'finished' || state.phase === 'hand-complete';
    const boardCount = state.communityCards.length;
    const burns = [0, 3, 4, 5].indexOf(boardCount);
    const expectedBoard = { preflop: 0, flop: 3, turn: 4, river: 5 };
    const acting = state.players.find((player) => player.seat === state.turn);
    if (burns < 0 || (!settled && boardCount !== expectedBoard[state.phase as keyof typeof expectedBoard])
      || (settled ? state.turn !== null || !validSettlement(state, seated) : !acting || acting.folded || acting.eliminated || acting.allIn || state.lastHandResult !== null)
      || (state.phase === 'finished') !== Boolean(state.result)
      || state.players.some((player) => ![0, 2].includes(player.holeCards.length) || (!player.eliminated && player.holeCards.length !== 2) || player.streetCommitted > player.totalCommitted)
      || state.players.reduce((sum, { totalCommitted }) => sum + totalCommitted, 0) !== state.pot) return null;
    const cards = [...state.deck, ...state.communityCards, ...state.players.flatMap((player) => player.holeCards)];
    if (cards.length + burns !== 52 || new Set(cards.map((card) => card.id)).size !== cards.length || !cards.every(validCard)) return null;
    const chips = state.players.reduce((sum, player) => sum + player.stack + (settled ? 0 : player.totalCommitted), 0);
    if (chips !== state.playerCount * 1_000) return null;
    return { ...match, state };
  } catch { return null; }
}

export function readPokerPractice(storage?: Pick<Storage, 'getItem'>): PokerPracticeMatch | null {
  try {
    const source = storage ?? localStorage;
    return parsePokerPractice(source.getItem(pokerPracticeKey)) ?? parsePokerPractice(source.getItem(pokerPracticeBackupKey));
  } catch { return null; }
}

export function savePokerPractice(match: PokerPracticeMatch): void {
  const serialized = JSON.stringify(match);
  const previous = localStorage.getItem(pokerPracticeKey);
  if (previous === serialized) return;
  if (previous !== null && parsePokerPractice(previous)) localStorage.setItem(pokerPracticeBackupKey, previous);
  localStorage.setItem(pokerPracticeKey, serialized);
}
