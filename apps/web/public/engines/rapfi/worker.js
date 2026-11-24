// GameHall talks to the standalone Rapfi engine using the Gomocup protocol.
// Engine sources, licenses and reproducible build instructions are in ./source/.
importScripts('./rapfi-single-simd128.js');

let enginePromise;
let bestMove;
let winRates;
let latestEvaluation;

async function loadEngine() {
  const engine = await Rapfi({
    locateFile: name => new URL(name, self.location.href).href,
    onReceiveStdout(line) {
      const output = line.trim();
      const move = /^(\d+),(\d+)$/.exec(output);
      if (move) bestMove = { type: 'place', col: Number(move[1]), row: Number(move[2]) };
      // The evaluator reports win, loss and draw separately, always from Black's perspective.
      const rates = /^MESSAGE Evaluator Eval\[Black\]: \S+ WR: ([\d.]+) LR: ([\d.]+) DR: ([\d.]+)$/.exec(output);
      if (rates) winRates = { black: Number(rates[1]), white: Number(rates[2]) };
    },
  });
  engine.sendCommand('START 15');
  engine.sendCommand('INFO rule 0');
  engine.sendCommand('INFO max_memory 67108864');
  engine.sendCommand('INFO timeout_turn 1200');
  return engine;
}

self.onmessage = async ({ data }) => {
  const { requestId, moves } = data;
  const evaluate = data.purpose === 'evaluate';
  if (evaluate) latestEvaluation = requestId;
  try {
    const state = JSON.parse(data.stateJson);
    const isHint = data.purpose === 'hint';
    const canSearch = (isHint && state.turn === 0)
      || (data.purpose === 'move' && data.difficulty === 'hell' && state.turn === 1);
    if (state.kind !== 'gomoku' || state.phase !== 'playing' || !Array.isArray(moves)
        || moves.length !== state.moveCount || (!evaluate && !canSearch)) {
      throw new Error('Invalid position');
    }
    const engine = await (enginePromise ??= loadEngine().catch(error => {
      enginePromise = undefined;
      throw error;
    }));
    // After initialization, sendCommand and its stdout callbacks run synchronously in this single-thread build.
    // Gomocup identifies the side asking for a move as 1. Evaluation uses black as 1.
    const selfPlayer = evaluate ? state.blackPlayer : state.turn;
    const entries = moves.map(({ row, col }) => `${col},${row},${state.board[row * 15 + col] === selfPlayer ? 1 : 2}`);
    if (evaluate) {
      if (latestEvaluation !== requestId) return;
      winRates = null;
      engine.sendCommand(['YXBOARD', ...entries, 'DONE'].join('\n'));
      engine.sendCommand('TRACESEARCH');
      const winRate = state.blackPlayer === 0 ? winRates?.black : winRates?.white;
      if (!Number.isFinite(winRate) || winRate < 0 || winRate > 1) throw new Error('Missing evaluation');
      self.postMessage({ requestId, purpose: 'evaluate', winRate });
      return;
    }
    self.postMessage({ requestId, status: 'ready' });
    engine.sendCommand('INFO time_left 1000000');
    bestMove = null;
    if (moves.length) {
      engine.sendCommand(['BOARD', ...entries, 'DONE'].join('\n'));
    } else {
      engine.sendCommand('RESTART');
      engine.sendCommand('BEGIN');
    }
    if (!bestMove || bestMove.row >= 15 || bestMove.col >= 15 || state.board[bestMove.row * 15 + bestMove.col] !== null) throw new Error('No legal move');
    self.postMessage(isHint ? { requestId, hint: { action: bestMove } } : { requestId, action: bestMove });
  } catch {
    if (evaluate) self.postMessage({ requestId, purpose: 'evaluate', winRate: null });
    else self.postMessage({ requestId, error: '引擎未能完成这步，请重试。' });
  }
};
