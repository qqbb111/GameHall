import { Worker } from 'node:worker_threads';
import type { PokerDecision, PokerLevel, PokerObservation } from '@gamehall/game-core';

export class PokerEvaluator {
  private worker: Worker | null = null;
  private nextId = 0;
  private closed = false;
  private readonly jobs = new Map<number, { resolve: (value?: PokerDecision) => void; timer: NodeJS.Timeout }>();

  evaluate(observation: PokerObservation, level: PokerLevel): Promise<PokerDecision | undefined> {
    if (this.closed || this.jobs.size >= 16) return Promise.resolve(undefined);
    if (!this.worker) {
      const source = import.meta.url.endsWith('.ts');
      const worker = new Worker(new URL(source ? './poker-ai-worker-dev.mjs' : './poker-ai-worker.js', import.meta.url), { execArgv: [] });
      worker.unref();
      this.worker = worker;
      worker.on('message', ({ id, decision }: { id: number; decision?: PokerDecision }) => {
        if (this.worker !== worker) return;
        this.complete(id, decision);
      });
      const failed = () => { if (this.worker === worker) void this.stop(); };
      worker.on('error', failed);
      worker.on('exit', failed);
    }
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.jobs.set(id, { resolve, timer: setTimeout(() => void this.stop(), 3_000).unref() });
      this.worker?.postMessage({ id, observation, level });
    });
  }

  private complete(id: number, decision?: PokerDecision) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    clearTimeout(job.timer);
    job.resolve(decision);
  }

  private async stop() {
    const worker = this.worker;
    this.worker = null;
    for (const id of this.jobs.keys()) this.complete(id);
    if (worker) await worker.terminate();
  }

  async close() {
    this.closed = true;
    await this.stop();
  }
}
