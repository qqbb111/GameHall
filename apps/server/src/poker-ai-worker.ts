import { parentPort } from 'node:worker_threads';
import { choosePokerAction, type PokerObservation, type PokerLevel } from '@gamehall/game-core';

parentPort?.on('message', ({ id, observation, level }: { id: number; observation: PokerObservation; level: PokerLevel }) => {
  try {
    parentPort?.postMessage({ id, decision: choosePokerAction(observation, level) });
  } catch {
    parentPort?.postMessage({ id });
  }
});
