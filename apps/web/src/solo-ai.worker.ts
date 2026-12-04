/// <reference lib="webworker" />
import { connectFourDefinition, dotsAndBoxesDefinition, gomokuDefinition, reversiDefinition } from '@gamehall/game-core';
import { chooseGomokuMove, chooseSoloMove, recommendSoloHint, type SoloAction, type SoloGameId, type SoloHint } from './solo-ai';
import type { PracticeDifficulty } from './practice-difficulty';
import type { GomokuRates } from './useGomokuWinRate';

export type SoloWorkerRequest = { requestId: number; purpose: 'move' | 'hint'; gameId: SoloGameId; difficulty: PracticeDifficulty; stateJson: string };
export type SoloWorkerResponse = { requestId: number; purpose?: 'evaluate'; rates?: GomokuRates | null; action?: SoloAction; hint?: SoloHint; status?: 'ready'; error?: string };

self.onmessage = (event: MessageEvent<SoloWorkerRequest>) => {
  const { requestId, purpose, gameId, difficulty, stateJson } = event.data;
  try {
    if (difficulty !== 'easy' && difficulty !== 'thoughtful') throw new Error('invalid difficulty');
    const state = gameId === 'connect-four' ? connectFourDefinition.deserialize(stateJson)
      : gameId === 'reversi' ? reversiDefinition.deserialize(stateJson)
      : gameId === 'dots-and-boxes' ? dotsAndBoxesDefinition.deserialize(stateJson)
        : gameId === 'gomoku' ? gomokuDefinition.deserialize(stateJson) : null;
    if (!state || state.phase !== 'playing') throw new Error('invalid game state');
    if (purpose !== 'move' && purpose !== 'hint') throw new Error('invalid purpose');
    let response: SoloWorkerResponse;
    if (purpose === 'hint') {
      if (state.turn !== 0) throw new Error('invalid hint request');
      const hint = state.kind === 'gomoku' ? { action: chooseGomokuMove(state, 'thoughtful') } : recommendSoloHint(state);
      response = { requestId, hint };
    } else {
      if (state.turn !== 1) throw new Error('invalid move turn');
      response = { requestId, action: chooseSoloMove(state, difficulty) };
    }
    self.postMessage(response);
  } catch {
    const response: SoloWorkerResponse = { requestId, error: '电脑暂时无法完成这步，请重试' };
    self.postMessage(response);
  }
};
