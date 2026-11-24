import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyGomokuAction, createGomokuState } from '@gamehall/game-core';

// Run the shipped classic worker (including its WASM and weights) with local asset reads.
function engineWorker() {
  const root = path.resolve('public/engines/rapfi');
  const replies = [];
  const context = createContext({
    URL, console, TextDecoder, TextEncoder, performance, setTimeout, clearTimeout,
    WorkerGlobalScope: class {}, location: new URL('http://localhost/engines/rapfi/worker.js'),
    postMessage: message => replies.push(message),
    fetch: async url => {
      const file = path.basename(new URL(url).pathname);
      return new Response(readFileSync(path.join(root, file)), {
        headers: { 'Content-Type': file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' },
      });
    },
  });
  context.self = context;
  context.importScripts = file => runInContext(readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  context.importScripts('worker.js');
  return async (blackPlayer, sequence) => {
    let state = createGomokuState(blackPlayer);
    const moves = sequence.map(([col, row]) => ({ row, col }));
    for (const move of moves) {
      const result = applyGomokuAction(state, state.turn, { type: 'place', ...move });
      if (!result.ok) throw new Error('Invalid fixture');
      state = result.state;
    }
    const requestId = replies.length + 1;
    await context.onmessage({ data: { requestId, purpose: 'move', difficulty: 'hell', stateJson: JSON.stringify(state), moves } });
    expect(replies.at(-2)).toEqual({ requestId, status: 'ready' });
    return replies.at(-1)?.action;
  };
}

describe('bundled Rapfi freestyle engine', () => {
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
