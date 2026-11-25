import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compileFunction } from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';

// The distributed Emscripten loader is a classic script. Load that same factory
// with Node's file reader, keeping its WASM and neural network off the HTTP thread.
const directory = workerData.directory;
const loader = readFileSync(path.join(directory, 'rapfi-single-simd128.js'), 'utf8');
const createRapfi = compileFunction(loader + '\nreturn Rapfi;', ['require', '__dirname'])(createRequire(import.meta.url), directory);
let rates;
const engine = await createRapfi({
  locateFile: name => path.join(directory, name),
  onReceiveStdout(line) {
    const match = /^MESSAGE Evaluator Eval\[Black\]: \S+ WR: ([\d.]+) LR: ([\d.]+) DR: ([\d.]+)$/.exec(line.trim());
    if (match) rates = { black: Number(match[1]), white: Number(match[2]), draw: Number(match[3]) };
  },
});
engine.sendCommand('START 15');
engine.sendCommand('INFO rule 0');
engine.sendCommand('INFO max_memory 67108864');

parentPort.on('message', position => {
  const black = [], white = [];
  for (let index = 0; index < position.length; index++) {
    const stone = position[index];
    if (stone === '.') continue;
    const coordinates = (index % 15) + ',' + Math.floor(index / 15);
    if (stone === 'b') black.push(coordinates + ',1');
    else white.push(coordinates + ',2');
  }
  const entries = black.flatMap((stone, i) => white[i] ? [stone, white[i]] : [stone]);
  rates = undefined;
  engine.sendCommand(['YXBOARD', ...entries, 'DONE'].join('\n'));
  engine.sendCommand('TRACESEARCH');
  if (!rates || !Object.values(rates).every(value => Number.isFinite(value) && value >= 0 && value <= 1)
      || Math.abs(rates.black + rates.white + rates.draw - 1) > 0.001) throw new Error('Missing Rapfi probabilities');
  parentPort.postMessage({ position, rates });
});
