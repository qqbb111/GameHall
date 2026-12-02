import { choosePokerAction, type PokerDecision, type PokerLevel, type PokerObservation } from '@gamehall/game-core';

export type PokerWorkerRequest = { id: number; observation: PokerObservation; level: PokerLevel };
export type PokerWorkerResponse = { id: number; decision?: PokerDecision };

self.onmessage = ({ data }: MessageEvent<PokerWorkerRequest>) => {
  try {
    self.postMessage({ id: data.id, decision: choosePokerAction(data.observation, data.level) } satisfies PokerWorkerResponse);
  } catch {
    self.postMessage({ id: data.id } satisfies PokerWorkerResponse);
  }
};
