import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { DecompressionStream } from 'node:stream/web';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyGomokuAction, createGomokuState } from '@gamehall/game-core';
import { packRapfi } from '../rapfi-pack.ts';

// Run the shipped classic worker (including its WASM and weights) with local asset reads.
function engineWorker(onDownload, packedFetch) {
  const root = path.resolve('public/engines/rapfi');
  const replies = [];
  const context = createContext({
    URL, console, TextDecoder, TextEncoder, performance, setTimeout, clearTimeout,
    DecompressionStream, Response, AbortController, crypto: webcrypto,
    WorkerGlobalScope: class {}, location: new URL('http://localhost/engines/rapfi/worker.js?v=3' + (packedFetch ? '&pack=1' : '')),
    postMessage: message => {
      if (message.status === 'download') onDownload?.(message);
      else replies.push(message);
    },
    fetch: async (url, options) => {
      if (packedFetch && new URL(url).pathname.includes('/parts')) return packedFetch(url, options);
      const file = path.basename(new URL(url).pathname);
      const bytes = readFileSync(path.join(root, file));
      const body = onDownload && file.endsWith('.data') ? new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 131_072));
          controller.enqueue(bytes.subarray(131_072));
          controller.close();
        },
      }) : bytes;
      return new Response(body, {
        headers: { 'Content-Type': file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' },
      });
    },
  });
  context.self = context;
  context.importScripts = file => runInContext(readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  context.importScripts('worker.js');
  let nextRequestId = 0;
  return async (blackPlayer, sequence, purpose = 'move', difficulty = 'hell', suffixFrom = 0) => {
    let state = createGomokuState(blackPlayer);
    const moves = sequence.map(([col, row]) => ({ row, col }));
    for (const move of moves) {
      const result = applyGomokuAction(state, state.turn, { type: 'place', ...move });
      if (!result.ok) throw new Error('Invalid fixture');
      state = result.state;
    }
    const requestId = ++nextRequestId;
    const fromBook = purpose === 'opening';
    await context.onmessage({ data: { requestId, purpose: fromBook ? 'move' : purpose, difficulty, stateJson: JSON.stringify(state), moves: moves.slice(suffixFrom) } });
    if (fromBook) {
      const reply = replies.filter(message => message.requestId === requestId);
      expect(reply).toEqual([{ requestId, action: expect.anything() }]);
      const action = reply[0].action;
      expect(applyGomokuAction(state, state.turn, action).ok).toBe(true);
      return action;
    }
    if (purpose === 'evaluate') {
      const reply = replies.find(message => message.requestId === requestId);
      expect(reply).toEqual({ requestId, purpose, winRate: expect.any(Number),
        rates: { black: expect.any(Number), white: expect.any(Number), draw: expect.any(Number) } });
      expect(reply.winRate).toBe(blackPlayer === 0 ? reply.rates.black : reply.rates.white);
      expect(reply.rates.black + reply.rates.white + reply.rates.draw).toBeCloseTo(1, 3);
      return reply.rates;
    }
    expect(replies.at(-2)).toEqual({ requestId, status: 'ready' });
    if (purpose === 'hint') {
      expect(replies.at(-1)).toEqual({ requestId, hint: { action: expect.anything() } });
      return replies.at(-1).hint.action;
    }
    return replies.at(-1)?.action;
  };
}

describe('bundled Rapfi freestyle engine', () => {
  it('can reply during download on either side, with a legal response for every covered opening', async () => {
    const request = engineWorker();
    const center = [7, 7];
    expect(await request(1, [], 'opening')).toEqual({ type: 'place', col: 7, row: 7 });
    const pair = await request(0, [center], 'opening');
    for (let i = 0; i < 225; i++) {
      const cell = [i % 15, Math.floor(i / 15)];
      await request(0, [cell], 'opening');
      if (i === 112) continue;
      await request(1, [center, cell], 'opening');
      if (i !== pair.row * 15 + pair.col) await request(0, [center, [pair.col, pair.row], cell], 'opening');
    }
    // An uncovered position must finish the live engine load. Even a known
    // opening subsequently uses the normal ready + search path.
    await request(1, [[0, 0], center]);
    await request(1, []);
  });

  it('loads the production parts once across requests, retrying only the corrupted part without overcounting', async () => {
    const assets = new Map();
    const manifest = packRapfi('public', (key, data) => assets.set(key, data));
    const total = manifest.reduce((sum, part) => sum + part.size, 0);
    expect(total).toBeLessThan(10_063_007 + 1_263_368);
    const progress = [], requests = [];
    const bad = manifest[2].file;
    const evaluate = engineWorker(message => progress.push(message), async (url, options) => {
      const file = new URL(url).pathname.split('/rapfi/')[1];
      if (file === 'parts.json') {
        expect(url.searchParams.get('v')).toBe('3');
        expect(options.cache).toBe('force-cache');
        return Response.json(manifest);
      }
      requests.push([file, options.cache]);
      const bytes = assets.get(file).slice();
      if (file === bad && options.cache === 'force-cache') {
        const broken = Uint8Array.from(bytes);
        broken[0] ^= 1;
        return new Response(broken);
      }
      return new Response(bytes);
    });
    const [initial, hint] = await Promise.all([evaluate(0, [], 'evaluate'), evaluate(0, [], 'hint')]);
    expect(initial.black).toBeCloseTo(.7559, 4);
    expect(hint).toEqual({ type: 'place', row: 7, col: 7 });
    expect(requests.filter(([, cache]) => cache === 'force-cache')).toEqual(manifest.map(part => [part.file, 'force-cache']));
    expect(requests.filter(([, cache]) => cache === 'reload')).toEqual([[bad, 'reload']]);
    expect(progress.at(-1)).toEqual({ status: 'download', loaded: total, total });
    expect(progress.every(({ loaded }, i) => i === 0 || loaded > progress[i-1].loaded)).toBe(true);
  });

  it('uses the original WASM and model if a static host has no pack manifest', async () => {
    const request = engineWorker(undefined, async () => new Response('missing', { status: 404 }));
    expect((await request(0, [], 'evaluate')).black).toBeCloseTo(.7559, 4);
    const unavailable = engineWorker(undefined, async () => { throw new TypeError('network'); });
    expect((await unavailable(0, [], 'evaluate')).black).toBeCloseTo(.7559, 4);
  });

  it('reports the actual bytes streamed by the bundled weight loader without a Content-Length header', async () => {
    const progress = [];
    const request = engineWorker(message => progress.push(message));
    expect((await request(0, [], 'evaluate')).black).toBeCloseTo(.7559, 4);
    expect(progress).toEqual([
      { status: 'download', loaded: 131_072, total: 10_063_007 },
      { status: 'download', loaded: 10_063_007, total: 10_063_007 },
    ]);
  });
  it('reads the human color’s win probability, excludes draws and evaluates the played board after a hint', async () => {
    const request = engineWorker();
    const [black, hint] = await Promise.all([request(0, [], 'evaluate'), request(0, [], 'hint')]);
    const white = await request(1, [], 'evaluate');
    expect(black.black).toBeCloseTo(.7559, 2);
    expect(black.white).toBeCloseTo(.0426, 2);
    expect(black.draw).toBeCloseTo(.2015, 2);
    expect(white).toEqual(black);
    expect(hint).toEqual({ type: 'place', row: 7, col: 7 });
    expect(await request(0, [], 'evaluate')).toEqual(black);
    expect(await request(0, [[7, 7]], 'evaluate')).not.toEqual(black);
    const openFour = [[4, 7], [1, 0], [5, 7], [8, 1], [6, 7], [5, 3], [7, 7]];
    const attack = await request(0, openFour, 'evaluate');
    expect(attack.black).toBeGreaterThan(.99);
    expect((await request(1, openFour, 'evaluate')).white).toBeLessThan(.01);
    expect(await request(0, openFour, 'evaluate', 'hell', openFour.length - 1)).toEqual(attack);
  });
  it('advises the human as black or white in every tier and can revisit an empty board', async () => {
    const choose = engineWorker();
    // Each color has a different winning square. The hint must finish the human line.
    const race = [[0, 4], [0, 9], [1, 4], [1, 9], [2, 4], [2, 9], [3, 4], [3, 9]];
    expect(await choose(0, race, 'hint', 'easy')).toEqual({ type: 'place', col: 4, row: 4 });
    expect(await choose(1, [...race, [14, 14]], 'hint', 'thoughtful'))
      .toEqual({ type: 'place', col: 4, row: 9 });
    expect(await choose(0, [], 'hint', 'hell')).toEqual({ type: 'place', col: 7, row: 7 });
  });

  it('switches colors and restores positions, takes a five, blocks the only losing reply and creates a double four', async () => {
    const choose = engineWorker();
    const row = [[3, 1], [2, 1], [4, 1], [10, 8], [5, 1], [11, 9], [6, 1]];
    expect(await choose(1, [...row, [12, 6]])).toEqual({ type: 'place', col: 7, row: 1 });
    expect(await choose(0, row)).toEqual({ type: 'place', col: 7, row: 1 });
    const fork = [[2, 5], [1, 5], [3, 5], [5, 1], [4, 5], [12, 0],
      [5, 2], [14, 2], [5, 3], [13, 10], [5, 4], [0, 13]];
    expect(await choose(1, fork)).toEqual({ type: 'place', col: 5, row: 5 });
  });
});
