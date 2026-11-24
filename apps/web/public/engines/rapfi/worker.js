// GameHall talks to the standalone Rapfi engine using the Gomocup protocol.
// Engine sources, licenses and reproducible build instructions are in ./source/.
importScripts('./rapfi-single-simd128.js');

let engine;
let bestMove;

self.onmessage = async ({ data }) => {
  const { requestId, moves } = data;
  try {
    const state = JSON.parse(data.stateJson);
    if (data.purpose !== 'move' || data.difficulty !== 'hell' || state.kind !== 'gomoku'
        || state.phase !== 'playing' || state.turn !== 1 || moves.length !== state.moveCount) {
      throw new Error('Invalid position');
    }
    if (!engine) {
      engine = await Rapfi({
        locateFile: name => new URL(name, self.location.href).href,
        onReceiveStdout(line) {
          const match = /^(\d+),(\d+)$/.exec(line.trim());
          if (match) bestMove = { type: 'place', col: Number(match[1]), row: Number(match[2]) };
        },
      });
      engine.sendCommand('START 15');
      engine.sendCommand('INFO rule 0');
      engine.sendCommand('INFO max_memory 67108864');
      engine.sendCommand('INFO timeout_turn 1200');
    }
    self.postMessage({ requestId, status: 'ready' });
    engine.sendCommand('INFO time_left 1000000');
    bestMove = null;
    // BOARD starts a fresh position. Move order also tells Rapfi which side is black.
    if (moves.length) {
      const entries = moves.map(({ row, col }) => `${col},${row},${state.board[row * 15 + col] === 1 ? 1 : 2}`);
      engine.sendCommand(['BOARD', ...entries, 'DONE'].join('\n'));
    } else engine.sendCommand('BEGIN');
    if (!bestMove || state.board[bestMove.row * 15 + bestMove.col] !== null) throw new Error('No legal move');
    self.postMessage({ requestId, action: bestMove });
  } catch {
    self.postMessage({ requestId, error: '地狱引擎未能完成这步，请重试。' });
  }
};
