/// <reference lib="es2024.promise" />
import { Worker } from 'node:worker_threads';
import { applyGomokuAction, createGomokuState, GOMOKU_SIZE, isExactObject, type GomokuState } from '@gamehall/game-core';

export function parseSoloGomokuPosition(body: unknown): GomokuState | null {
  if (!isExactObject(body, ['moves']) || !Array.isArray(body.moves) || body.moves.length > GOMOKU_SIZE ** 2) return null;
  // The estimate only identifies stone colors. Black always plays the first recorded move.
  let state = createGomokuState(0);
  for (const move of body.moves as unknown[]) {
    if (!isExactObject(move, ['row', 'col']) || typeof move.row !== 'number' || typeof move.col !== 'number') return null;
    const placed = applyGomokuAction(state, state.turn, { type: 'place', row: move.row, col: move.col });
    if (!placed.ok) return null;
    state = placed.state;
  }
  return state;
}

type Rates = { black: number; white: number; draw: number };
type Job = { promise: Promise<Rates>; resolve: (rates: Rates) => void; reject: (error: Error) => void };

export class GomokuOdds {
  private worker: Worker | null = null;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly cache = new Map<string, Rates>();
  private readonly pending = new Map<string, Job>();

  constructor(private readonly directory: string) {}

  async evaluate(state: GomokuState) {
    const position = state.board.map(stone => stone === null ? '.' : stone === state.blackPlayer ? 'b' : 'w').join('');
    if (state.result?.type === 'win') {
      const black = Number(state.result.winner === state.blackPlayer);
      return { position, finished: true, rates: { black, white: 1 - black, draw: 0 } };
    }
    if (state.result?.type === 'draw') return { position, finished: true, rates: { black: 0, white: 0, draw: 1 } };
    const rates = this.cache.get(position) ?? await this.enqueue(position);
    return { position, rates };
  }

  private enqueue(position: string): Promise<Rates> {
    const existing = this.pending.get(position);
    if (existing) return existing.promise;
    if (this.closed || this.pending.size >= 32) throw new Error('Evaluator unavailable');
    if (!this.worker) {
      const worker = new Worker(new URL('./gomoku-odds-worker.js', import.meta.url), {
        workerData: { directory: this.directory }, execArgv: [],
      });
      this.worker = worker;
      worker.on('message', ({ position, rates }: { position: string; rates: Rates }) => {
        if (this.worker !== worker) return;
        const job = this.pending.get(position);
        if (!job) return;
        this.cache.set(position, rates);
        if (this.cache.size > 512) this.cache.delete(this.cache.keys().next().value!);
        this.pending.delete(position);
        job.resolve(rates);
        this.armTimer();
      });
      const failed = () => { if (this.worker === worker) void this.stopWorker(); };
      worker.on('error', failed);
      worker.on('exit', failed);
    }
    const job = Promise.withResolvers<Rates>();
    const first = this.pending.size === 0;
    this.pending.set(position, job);
    this.worker.postMessage(position);
    if (first) this.armTimer();
    return job.promise;
  }

  private armTimer() {
    clearTimeout(this.timer);
    // Bound a stalled job and release the idle network and WASM memory.
    this.timer = setTimeout(() => void this.stopWorker(), this.pending.size ? 10_000 : 60_000).unref();
  }

  private async stopWorker() {
    clearTimeout(this.timer);
    const worker = this.worker;
    this.worker = null;
    for (const job of this.pending.values()) job.reject(new Error('Evaluator unavailable'));
    this.pending.clear();
    if (worker) await worker.terminate();
  }

  async close() {
    this.closed = true;
    this.cache.clear();
    await this.stopWorker();
  }
}
