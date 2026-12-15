// Optional offline step. Generate the cold-start replies with the same WASM,
// freestyle rules, memory limit and turn budget as the practice worker.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { compileFunction } from 'node:vm';

const root = fileURLToPath(new URL('../public/engines/rapfi/', import.meta.url));
const loader = readFileSync(join(root, 'rapfi-single-simd128.js'), 'utf8');
const factory = compileFunction(loader + '\nreturn Rapfi;', ['require', '__dirname'])(createRequire(import.meta.url), root);
let move;
const engine = await factory({
  locateFile: name => join(root, name),
  onReceiveStdout(line) {
    const pos = /^(\d+),(\d+)$/.exec(line.trim());
    if (pos) move = Number(pos[1]) + Number(pos[2]) * 15;
  },
});
for (const cmd of ['START 15', 'INFO rule 0', 'INFO max_memory 67108864', 'INFO timeout_turn 1200']) engine.sendCommand(cmd);

function search(cells) {
  move = null;
  engine.sendCommand('RESTART');
  engine.sendCommand('INFO time_left 1000000');
  const entries = cells.map((i, ply) => [i % 15, Math.floor(i / 15), ply % 2 === cells.length % 2 ? 1 : 2].join(','));
  engine.sendCommand(cells.length ? ['BOARD', ...entries, 'DONE'].join('\n') : 'BEGIN');
  if (move === null || move < 0 || move >= 225 || cells.includes(move)) throw Error('Invalid opening reply');
  return move;
}

// Reflect the answer only when the whole prefix is invariant under the symmetry.
const transforms = Array.from({length: 8}, (_, k) => i => {
  let x = i % 15, y = Math.floor(i / 15);
  if (k & 1) [x, y] = [y, x];
  return (k & 2 ? 14 - x : x) + (k & 4 ? 14 - y : y) * 15;
});
function replies(prefix) {
  const table = Array(225).fill(-1);
  const same = transforms.filter(t => prefix.every(i => t(i) === i));
  for (let j = 0; j < 225; j++) {
    const i = (j + 112) % 225;
    if (prefix.includes(i) || table[i] !== -1) continue;
    const reply = search([...prefix, i]);
    for (const t of same) if (table[t(i)] === -1) table[t(i)] = t(reply);
  }
  return table;
}
const center = search([]);
if (center !== 112) throw Error('Unexpected first move');
function emit(name, table) {
  const rows = Array.from({length: 15}, (_, r) => '  ' + table.slice(15*r, 15*r+15).join(', ') + ',');
  console.log('const ' + name + ' = [\n' + rows.join('\n') + '\n];');
}
console.log('// Generated with scripts/rapfi-openings.mjs. Cell index = row * 15 + column.');
const second = replies([]);
emit('afterBlack', second);
emit('afterCenterWhite', replies([center]));
emit('afterCenterPair', replies([center, second[center]]));
