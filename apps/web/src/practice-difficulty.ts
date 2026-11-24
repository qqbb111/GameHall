import type { SoloDifficulty, SoloGameId } from './solo-ai';

export type PracticeDifficulty = SoloDifficulty | 'hell';

export const difficultyNames: Record<PracticeDifficulty, string> = {
  easy: '轻松', thoughtful: '认真', hell: '地狱',
};

export function supportsDifficulty(game: SoloGameId, value: unknown): value is PracticeDifficulty {
  return value === 'easy' || value === 'thoughtful' || (game === 'gomoku' && value === 'hell');
}
