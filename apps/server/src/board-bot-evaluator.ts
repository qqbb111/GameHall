import { Worker } from 'node:worker_threads';
import type { SoloAction, SoloState } from '@gamehall/game-core';
import type { BoardBotLevel } from '@gamehall/protocol';

export type BoardBotRequest = { state: SoloState; level: BoardBotLevel };
type Job = {
  request: BoardBotRequest;
  signal: AbortSignal;
  finish: (action?: SoloAction) => void;
};

export class BoardBotEvaluator {
  private worker: Worker | undefined;
  private timer: NodeJS.Timeout | undefined;
  private active: Job | undefined;
  private readonly queue = new Set<Job>();
  private readonly retiring = new Set<Promise<number>>();
  private closed = false;

  constructor(private readonly directory: string) {}

  evaluate(request: BoardBotRequest, signal: AbortSignal): Promise<SoloAction | undefined> {
    if (this.closed || signal.aborted || this.queue.size >= 32) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const abort = () => {
        if (this.active === job) this.stopWorker();
        else {
          this.queue.delete(job);
          job.finish();
        }
      };
      const job: Job = {
        request, signal,
        finish: (action) => {
          signal.removeEventListener('abort', abort);
          resolve(action);
        },
      };
      signal.addEventListener('abort', abort, { once: true });
      this.queue.add(job);
      this.runNext();
    });
  }

  private runNext(): void {
    if (this.closed || this.active || this.retiring.size > 0) return;
    const job = this.queue.values().next().value;
    if (!job) {
      if (this.worker) this.armTimer(60_000);
      return;
    }
    this.queue.delete(job);
    this.active = job;
    try {
      if (!this.worker) {
        const entry = import.meta.url.endsWith('.ts') ? './board-bot-worker-dev.mjs' : './board-bot-worker.js';
        const worker = new Worker(new URL(entry, import.meta.url), { workerData: { directory: this.directory }, execArgv: [] });
        this.worker = worker;
        worker.on('message', (action: SoloAction) => {
          if (this.worker !== worker) return;
          this.finishActive(action);
          this.runNext();
        });
        const failed = () => { if (this.worker === worker) this.stopWorker(); };
        worker.on('error', failed);
        worker.on('exit', failed);
        worker.unref();
      }
      this.armTimer(10_000);
      this.worker.postMessage(job.request);
    } catch {
      this.stopWorker();
    }
  }

  private armTimer(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.stopWorker(), delay).unref();
  }

  private finishActive(action?: SoloAction): void {
    const job = this.active;
    this.active = undefined;
    job?.finish(job.signal.aborted ? undefined : action);
  }

  private stopWorker(): void {
    clearTimeout(this.timer);
    const worker = this.worker;
    this.worker = undefined;
    this.finishActive();
    if (!worker) {
      this.runNext();
      return;
    }
    const stopped = worker.terminate();
    this.retiring.add(stopped);
    void stopped.then(() => this.retired(stopped), () => this.retired(stopped));
  }

  private retired(stopped: Promise<number>) {
    this.retiring.delete(stopped);
    this.runNext();
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue) job.finish();
    this.queue.clear();
    this.stopWorker();
    await Promise.allSettled(this.retiring);
  }
}
