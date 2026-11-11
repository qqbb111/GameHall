import type { FourCards } from '@gamehall/game-core';

export const operators = ['+', '-', '*', '/'] as const;
export type Operator = typeof operators[number];
export type Combination = { left: number; operator: Operator; right: number };
export type AnswerMode = 'cards' | 'keyboard';
export type AnswerDraft = { mode: AnswerMode; combinations: Combination[]; expression: string };
type Fraction = { numerator: number; denominator: number };
export type Operand = Fraction & { id: number; expression: string; card?: FourCards[number] };

const draftPrefix = '\0';
const maxExpressionLength = 128;
const rankLabels: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
export const twentyFourSuits = { S: '♠', H: '♥', D: '♦', C: '♣' } as const;

export function twentyFourRankLabel(rank: number): string {
  return rankLabels[rank] ?? String(rank);
}

export function twentyFourCardLabel(card: FourCards[number]): string {
  return `${twentyFourRankLabel(card.rank)}${twentyFourSuits[card.suit]}`;
}

function fraction(numerator: number, denominator: number): Fraction {
  let divisor = Math.abs(numerator);
  let remainder = Math.abs(denominator);
  while (remainder !== 0) [divisor, remainder] = [remainder, divisor % remainder];
  const sign = denominator < 0 ? -1 : 1;
  return { numerator: numerator / divisor * sign, denominator: denominator / divisor * sign };
}

export function formatOperand(value: Operand): string {
  return value.denominator === 1 ? String(value.numerator) : `${value.numerator}/${value.denominator}`;
}

export function combineOperands(operands: readonly Operand[], step: Combination): Operand[] | null {
  const left = operands.find((operand) => operand.id === step.left);
  const right = operands.find((operand) => operand.id === step.right);
  if (!left || !right || left === right || (step.operator === '/' && right.numerator === 0)) return null;

  // With four input ranks of at most 13, every integer product is exactly representable.
  const a = left.numerator * right.denominator;
  const b = right.numerator * left.denominator;
  const denominator = left.denominator * right.denominator;
  const value = step.operator === '+' ? fraction(a + b, denominator)
    : step.operator === '-' ? fraction(a - b, denominator)
    : step.operator === '*' ? fraction(left.numerator * right.numerator, denominator)
    : fraction(a, b);
  const result = { ...value, id: left.id | right.id, expression: `(${left.expression}${step.operator}${right.expression})` };
  return operands.flatMap((operand) => operand === left ? [result] : operand === right ? [] : [operand]);
}

export function replayCombinations(cards: FourCards, steps: readonly Combination[]): Operand[] | null {
  let operands: Operand[] = cards.map((card, index) => ({ id: 1 << index, card, numerator: card.rank, denominator: 1, expression: String(card.rank) }));
  for (const step of steps) {
    const combined = combineOperands(operands, step);
    if (!combined) return null;
    operands = combined;
  }
  return operands;
}

export function encodeAnswerDraft({ mode, combinations, expression }: AnswerDraft): string {
  if (combinations.length === 0 && expression === '') return '';
  if (combinations.length === 0 && mode === 'keyboard' && expression !== '') return expression;
  const steps = combinations.map(({ left, operator, right }) => `${left.toString(16)}${operator}${right.toString(16)}`).join('');
  return `${draftPrefix}${mode === 'cards' ? 'c' : 'k'}${steps}:${expression}`;
}

export function decodeAnswerDraft(cards: FourCards, draft: string, emptyMode: AnswerMode = 'cards'): AnswerDraft | null {
  if (!draft.startsWith(draftPrefix)) {
    return draft.length <= maxExpressionLength ? { mode: draft ? 'keyboard' : emptyMode, combinations: [], expression: draft } : null;
  }
  if (draft.length > maxExpressionLength + 12) return null;
  const parts = /^([ck])((?:[1-9a-f][+*/-][1-9a-f]){0,3}):([\s\S]*)$/.exec(draft.slice(1));
  if (!parts || parts[3]!.length > maxExpressionLength) return null;
  const combinations = (parts[2]!.match(/.{3}/g) ?? []).map(([left, operator, right]) => ({
    left: Number.parseInt(left!, 16), operator: operator as Operator, right: Number.parseInt(right!, 16),
  }));
  if (!replayCombinations(cards, combinations)) return null;
  return { mode: parts[1] === 'c' ? 'cards' : 'keyboard', combinations, expression: parts[3]! };
}
