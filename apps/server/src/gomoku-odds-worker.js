import { parentPort, workerData } from 'node:worker_threads';
import { loadRapfiEngine } from './rapfi-engine.ts';

let rates;
const engine = await loadRapfiEngine(workerData.directory, (line) => {
  const match = /^MESSAGE Evaluator Eval\[Black\]: \S+ WR: ([\d.]+) LR: ([\d.]+) DR: ([\d.]+)$/.exec(line.trim());
  if (match) rates = { black: Number(match[1]), white: Number(match[2]), draw: Number(match[3]) };
});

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
