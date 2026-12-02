import { useCallback, useEffect, useRef } from 'react';
import type { PokerDecision, PokerLevel, PokerObservation } from '@gamehall/game-core';
import type { PokerWorkerRequest, PokerWorkerResponse } from './poker-worker';

export function usePokerWorker() {
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const pending = useRef(new Map<number, (result?: PokerDecision) => void>());
  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    for (const reply of pending.current.values()) reply();
    pending.current.clear();
  }, []);
  useEffect(() => stop, [stop]);

  return useCallback((observation: PokerObservation, level: PokerLevel, signal: AbortSignal): Promise<PokerDecision | undefined> => {
    if (signal.aborted || typeof Worker === 'undefined') return Promise.resolve(undefined);
    try {
      if (!worker.current) {
        const current = new Worker(new URL('./poker-worker.ts', import.meta.url), { type: 'module' });
        current.onmessage = ({ data }: MessageEvent<PokerWorkerResponse>) => pending.current.get(data.id)?.(data.decision);
        const failed = () => { if (worker.current === current) stop(); };
        current.onmessageerror = failed;
        current.onerror = failed;
        worker.current = current;
      }
      const current = worker.current;
      const id = ++sequence.current;
      return new Promise((resolve) => {
        const abort = () => finish();
        const timer = window.setTimeout(stop, 3_000);
        function finish(value?: PokerDecision) {
          pending.current.delete(id);
          window.clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          resolve(value);
        }
        signal.addEventListener('abort', abort, { once: true });
        pending.current.set(id, finish);
        try { current.postMessage({ id, observation, level } satisfies PokerWorkerRequest); }
        catch { finish(); }
      });
    } catch { return Promise.resolve(undefined); }
  }, [stop]);
}
