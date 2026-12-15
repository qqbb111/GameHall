import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

// Keep the unmodified Emscripten files for the server and older browsers.
// Each completed part has its own immutable URL in the browser HTTP cache.
export function packRapfi(publicDir: string, emit: (name: string, bytes: Uint8Array) => void) {
  const read = (ext: string) => readFileSync(join(publicDir, 'engines/rapfi', `rapfi-single-simd128.${ext}`));
  function pack(bytes: Buffer) {
    const compressed = gzipSync(bytes);
    const hash = createHash('sha256').update(compressed).digest('hex');
    const file = `parts/${hash}.bin`;
    emit(file, compressed);
    return { file, size: compressed.length, raw: bytes.length };
  }
  const model = read('data');
  const parts = [pack(read('wasm'))];
  const step = 512 * 1024;
  for (let offset = 0; offset < model.length; offset += step) {
    parts.push(pack(model.subarray(offset, offset + step)));
  }
  return parts;
}

export function rapfiPack(): Plugin {
  let publicDir: string;
  return {
    name: 'gamehall-rapfi-pack',
    apply: 'build',
    configResolved(config) { publicDir = config.publicDir; },
    buildStart() {
      const emit = (name: string, source: Uint8Array | string) => {
        this.emitFile({ type: 'asset', fileName: 'engines/rapfi/' + name, source });
      };
      const parts = packRapfi(publicDir, emit);
      emit('parts.json', JSON.stringify(parts));
    },
  };
}
