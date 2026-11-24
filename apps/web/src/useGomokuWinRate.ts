import { useEffect, useRef, useState, type RefObject } from 'react';
import type { GomokuState } from '@gamehall/game-core';
import type { GomokuPoint } from './solo-progress';

export type RapfiCache = RefObject<Worker | null>;
export const readyRapfiWorkers = new WeakSet<Worker>();
export const ENGINE_LOAD_TIMEOUT = 60_000;
export const SEARCH_TIMEOUT = 7_000;

export function getRapfiWorker(cache: RapfiCache) {
  return cache.current ??= new Worker(import.meta.env.BASE_URL + 'engines/rapfi/worker.js');
}

export function discardWorker(worker: Worker | null, cache: RapfiCache) {
  if (worker === cache.current) cache.current = null;
  worker?.terminate();
}

type Evaluation = { state: GomokuState; winRate: number | null };
type EvaluationReply = { requestId: number; purpose?: string; winRate?: number | null };

export function useGomokuWinRate(state: GomokuState | null, moves: RefObject<GomokuPoint[]>, cache: RapfiCache) {
  const sequence = useRef(0);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!state || state.phase !== 'playing') return;
    const position = state;
    const requestId = ++sequence.current;
    let active = true;
    let worker: Worker | undefined;
    const warm = cache.current && readyRapfiWorkers.has(cache.current);
    const timer = window.setTimeout(workerFailed, warm ? SEARCH_TIMEOUT : ENGINE_LOAD_TIMEOUT);
    function detach() {
      window.clearTimeout(timer);
      worker?.removeEventListener('message', receive);
      worker?.removeEventListener('error', workerFailed);
    }
    function fail() {
      if (!active) return;
      detach();
      setEvaluation({ state: position, winRate: null });
    }
    function workerFailed() {
      if (worker) discardWorker(worker, cache);
      fail();
    }
    function receive({ data }: MessageEvent<EvaluationReply>) {
      if (!active || data?.purpose !== 'evaluate' || data.requestId !== requestId) return;
      const rate = data.winRate;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
        if (worker && !worker.onmessage) discardWorker(worker, cache);
        fail();
        return;
      }
      detach();
      if (worker) readyRapfiWorkers.add(worker);
      setEvaluation({ state: position, winRate: rate });
    }
    try {
      worker = getRapfiWorker(cache);
      worker.addEventListener('message', receive);
      worker.addEventListener('error', workerFailed);
      worker.postMessage({ purpose: 'evaluate', requestId, stateJson: JSON.stringify(state), moves: moves.current });
    } catch {
      queueMicrotask(() => { if (active) workerFailed(); });
    }
    return () => { active = false; detach(); };
  }, [state, moves, cache, attempt]);

  let label = '…';
  if (state?.result) {
    label = state.result.type === 'win' ? state.result.winner === 0 ? '100%' : '0%' : '和棋';
  } else if (state && evaluation?.state === state) {
    const rate = evaluation.winRate;
    if (rate === null) label = '重试';
    else label = rate < .01 ? '<1%' : rate > .99 ? '>99%' : `${Math.round(rate * 100)}%`;
  }
  return { label, retry: () => { setEvaluation(null); setAttempt(previous => previous + 1); } };
}
