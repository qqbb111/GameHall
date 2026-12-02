import type { PokerLevel } from '@gamehall/game-core';

export type PokerDifficulty = PokerLevel | 'mixed';
export const pokerDifficultyNames: Record<PokerDifficulty, string> = { easy: '简单', normal: '普通', hard: '困难', mixed: '混合' };

export function pokerBotName(seat: number): string { return `电脑 ${seat + 1}`; }
