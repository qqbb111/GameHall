// GameHall talks to the standalone Rapfi engine using the Gomocup protocol.
// Engine sources, licenses and reproducible build instructions are in ./source/.
importScripts('./rapfi-single-simd128.js');
// A missing optional opening table must not prevent normal engine startup.
try { importScripts('./openings.js'); } catch { /* Fall back to live search. */ }

let enginePromise;
let engineReady = false;
let bestMove;
let winRates;
let latestEvaluation;

// A completed part can be reused after the worker is killed (e.g. a page
// reload on a phone). The manifest shares the worker's release version.
async function loadParts(report) {
  const worker = new URL(self.location.href);
  if (!worker.searchParams.has('pack') || typeof DecompressionStream !== 'function') return;
  const url = new URL('./parts.json', worker);
  url.searchParams.set('v', worker.searchParams.get('v'));
  const manifest = await fetch(url, { cache: 'force-cache' }).catch(() => null);
  if (!manifest?.ok || !manifest.headers.get('content-type')?.includes('application/json')) return;
  const parts = await manifest.json();
  const total = parts.reduce((sum, part) => sum + part.size, 0);
  const model = new Uint8Array(parts.slice(1).reduce((sum, part) => sum + part.raw, 0));
  const controller = new AbortController();
  let loaded = 0, next = 0, offset = 0, wasm;

  async function readPart({ file, size, raw }) {
    let highWater = 0;
    const url = new URL(file, self.location.href);
    for (const cache of ['force-cache', 'reload']) {
      try {
        const response = await fetch(url, { cache, signal: controller.signal });
        if (!response.ok) throw Error('Missing Rapfi part');
        const packed = new Uint8Array(size);
        let position = 0;
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          packed.set(value, position);
          position += value.length;
          // Retrying a partial response must never count the same bytes twice.
          if (position > highWater) {
            loaded += position - highWater;
            highWater = position;
            report(loaded, total);
          }
        }
        if (position !== size) throw Error('Short Rapfi part');
        if (self.crypto?.subtle) {
          const digest = new Uint8Array(await self.crypto.subtle.digest('SHA-256', packed));
          const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
          if (file !== 'parts/' + hex + '.bin') throw Error('Corrupt Rapfi part');
        }
        const stream = new Response(packed).body.pipeThrough(new DecompressionStream('gzip'));
        const bytes = await new Response(stream).arrayBuffer();
        if (bytes.byteLength !== raw) throw Error('Unexpected Rapfi part length');
        return bytes;
      } catch (error) {
        if (controller.signal.aborted || cache === 'reload') throw error;
      }
    }
  }

  async function download() {
    while (next < parts.length) {
      const index = next++;
      const start = offset;
      if (index) offset += parts[index].raw;
      const bytes = await readPart(parts[index]);
      if (index === 0) wasm = await WebAssembly.compile(bytes);
      else model.set(new Uint8Array(bytes), start);
    }
  }
  try {
    await Promise.all([download(), download(), download()]);
  } catch (error) {
    controller.abort();
    throw error;
  }
  return {
    getPreloadedPackage: () => model.buffer,
    instantiateWasm: (imports, receive) => receive(new WebAssembly.Instance(wasm, imports)),
  };
}

async function loadEngine() {
  let lastPercent = -1, lastReport = 0;
  function report(loaded, total) {
    if (!loaded || !total) return;
    const percent = Math.min(100, Math.floor(100 * loaded / total));
    const now = performance.now();
    if (percent === lastPercent && now - lastReport < 1000) return;
    lastPercent = percent;
    lastReport = now;
    self.postMessage({ status: 'download', loaded, total });
  }
  const engine = await Rapfi({
    ...await loadParts(report),
    locateFile: name => new URL(name, self.location.href).href,
    setStatus(status) {
      const bytes = /^Downloading data\.\.\. \((\d+)\/(\d+)\)$/.exec(status);
      if (bytes) report(Number(bytes[1]), Number(bytes[2]));
    },
    onReceiveStdout(line) {
      const output = line.trim();
      const move = /^(\d+),(\d+)$/.exec(output);
      if (move) bestMove = { type: 'place', col: Number(move[1]), row: Number(move[2]) };
      // The evaluator reports win, loss and draw separately, always from Black's perspective.
      const rates = /^MESSAGE Evaluator Eval\[Black\]: \S+ WR: ([\d.]+) LR: ([\d.]+) DR: ([\d.]+)$/.exec(output);
      if (rates) winRates = { black: Number(rates[1]), white: Number(rates[2]), draw: Number(rates[3]) };
    },
  });
  engine.sendCommand('START 15');
  engine.sendCommand('INFO rule 0');
  engine.sendCommand('INFO max_memory 67108864');
  engine.sendCommand('INFO timeout_turn 1200');
  engineReady = true;
  return engine;
}

// These replies came from the same Rapfi build. Only exact opening positions
// are eligible, and evaluation and hints always wait for the real engine.
function openingReply(state, moves) {
  if (typeof afterBlack === 'undefined' || moves.length > 3) return;
  const cells = moves.map(({ row, col }) => row * 15 + col);
  if (cells.some((cell, i) => state.board[cell] !== (i % 2 ? 1 - state.blackPlayer : state.blackPlayer))) return;
  const center = 112;
  let reply;
  if (cells.length === 0) reply = center;
  else if (cells.length === 1) reply = afterBlack[cells[0]];
  else if (cells[0] === center) {
    if (cells.length === 2) reply = afterCenterWhite[cells[1]];
    else if (cells[1] === afterBlack[center]) reply = afterCenterPair[cells[2]];
  }
  if (state.board[reply] === null) return { type: 'place', row: Math.floor(reply / 15), col: reply % 15 };
}

// Older rooms retained the board and only the tail of the move list. Static NNUE
// evaluation needs the occupied intersections and side to move, not the order of the opening.
function boardSetup(state) {
  const black = [], white = [];
  state.board.forEach((stone, index) => {
    if (stone !== null) (stone === state.blackPlayer ? black : white).push({ row: Math.floor(index / 15), col: index % 15 });
  });
  if (black.length + white.length !== state.moveCount || black.length !== Math.ceil(state.moveCount / 2)) throw new Error('Invalid board');
  return Array.from({ length: state.moveCount }, (_, ply) => (ply % 2 ? white : black)[Math.floor(ply / 2)]);
}

self.onmessage = async ({ data }) => {
  const { requestId } = data;
  const evaluate = data.purpose === 'evaluate';
  if (evaluate) latestEvaluation = requestId;
  try {
    const state = JSON.parse(data.stateJson);
    const recorded = data.moves ?? state.moves;
    const moves = evaluate && recorded?.length !== state.moveCount ? boardSetup(state) : recorded;
    const isHint = data.purpose === 'hint';
    const canSearch = (isHint && state.turn === 0)
      || (data.purpose === 'move' && data.difficulty === 'hell' && state.turn === 1);
    if (state.kind !== 'gomoku' || state.phase !== 'playing' || !Array.isArray(moves)
        || moves.length !== state.moveCount || (!evaluate && !canSearch)) {
      throw new Error('Invalid position');
    }
    if (!engineReady && data.purpose === 'move') {
      const action = openingReply(state, moves);
      if (action) {
        // Do not signal "ready" here. The shared evaluation is still downloading.
        self.postMessage({ requestId, action });
        return;
      }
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
      if (!winRates || !Object.values(winRates).every(rate => Number.isFinite(rate) && rate >= 0 && rate <= 1)) throw new Error('Missing evaluation');
      self.postMessage({ requestId, purpose: 'evaluate', winRate, rates: winRates });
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
    if (evaluate) self.postMessage({ requestId, purpose: 'evaluate', winRate: null, rates: null });
    else self.postMessage({ requestId, error: '引擎未能完成这步，请重试。' });
  }
};
