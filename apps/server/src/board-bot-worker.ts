import { parentPort, workerData } from 'node:worker_threads';
import { chooseSoloMove, GOMOKU_SIZE, type GomokuState, type SoloAction } from '@gamehall/game-core';
import type { BoardBotRequest } from './board-bot-evaluator';
import { loadRapfiEngine } from './rapfi-engine';

const port = parentPort;
if (!port) throw new Error('Board bot worker requires a parent port');
let enginePromise: ReturnType<typeof loadRapfiEngine> | undefined;
let bestMove: { type: 'place'; row: number; col: number } | undefined;

async function rapfiMove(state: GomokuState): Promise<SoloAction> {
  const engine = await (enginePromise ??= loadRapfiEngine(workerData.directory as string, (line) => {
    const result = /^(\d+),(\d+)$/.exec(line.trim());
    if (result) bestMove = { type: 'place', col: Number(result[1]), row: Number(result[2]) };
  }));
  engine.sendCommand('INFO timeout_turn 1200');
  engine.sendCommand('INFO time_left 1000000');
  bestMove = undefined;
  if (state.moveCount > 0) {
    const moves = state.moves;
    if (!moves || moves.length !== state.moveCount) throw new Error('Missing Gomoku move history');
    const entries = moves.map(({ row, col, player }) => `${col},${row},${player === state.turn ? 1 : 2}`);
    engine.sendCommand(['BOARD', ...entries, 'DONE'].join('\n'));
  } else {
    engine.sendCommand('RESTART');
    engine.sendCommand('BEGIN');
  }
  const move = bestMove as { type: 'place'; row: number; col: number } | undefined;
  if (!move || move.row >= GOMOKU_SIZE || move.col >= GOMOKU_SIZE
      || state.board[move.row * GOMOKU_SIZE + move.col] !== null) throw new Error('Rapfi did not return a legal move');
  return move;
}

port.on('message', async ({ state, level }: BoardBotRequest) => {
  if (level === 'hell' && state.kind !== 'gomoku') throw new Error('Unsupported Rapfi game');
  const action = level === 'hell' ? await rapfiMove(state as GomokuState)
    : chooseSoloMove(state.kind === 'gomoku' ? { ...state, deadlineAtMs: null } : state, level);
  port.postMessage(action);
});
