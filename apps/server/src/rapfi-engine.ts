import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compileFunction } from 'node:vm';

type RapfiEngine = { sendCommand: (command: string) => void };
type RapfiFactory = (options: {
  locateFile: (name: string) => string;
  onReceiveStdout: (line: string) => void;
}) => Promise<RapfiEngine>;

export async function loadRapfiEngine(directory: string, onReceiveStdout: (line: string) => void) {
  // The distributed Emscripten loader is a classic script.
  const loader = readFileSync(path.join(directory, 'rapfi-single-simd128.js'), 'utf8');
  const createRapfi = compileFunction(loader + '\nreturn Rapfi;', ['require', '__dirname'])(
    createRequire(import.meta.url), directory,
  ) as RapfiFactory;
  const engine = await createRapfi({ locateFile: (name) => path.join(directory, name), onReceiveStdout });
  engine.sendCommand('START 15');
  engine.sendCommand('INFO rule 0');
  engine.sendCommand('INFO max_memory 67108864');
  return engine;
}
