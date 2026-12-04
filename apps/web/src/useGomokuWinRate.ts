import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GomokuState } from '@gamehall/game-core';
import type { GomokuPoint } from './solo-progress';

export type RapfiCache = RefObject<Worker | null>;
export const readyRapfiWorkers = new WeakSet<Worker>();
const ENGINE_LOAD_TIMEOUT = 60_000;
const SEARCH_TIMEOUT = 7_000;
type Download = { lastByteAt: number; loaded: number; percent?: number; listeners: Set<() => void> };
const downloads = new WeakMap<Worker, Download>();

export function getRapfiWorker(cache: RapfiCache) {
  if (cache.current) return cache.current;
  // The static host also caches worker scripts. Refresh the message protocol
  // on existing deployments while keeping the large model and WASM URLs stable.
  const worker = new Worker(import.meta.env.BASE_URL + 'engines/rapfi/worker.js?v=2');
  const download: Download = { lastByteAt: Date.now(), loaded: 0, listeners: new Set() };
  downloads.set(worker, download);
  worker.addEventListener('message', ({ data }) => {
    if (data?.status !== 'download' || !Number.isSafeInteger(data.loaded) || !Number.isSafeInteger(data.total)
        || data.total <= 0 || data.loaded <= download.loaded || readyRapfiWorkers.has(worker)) return;
    download.loaded = data.loaded;
    download.lastByteAt = Date.now();
    download.percent = Math.min(100, Math.floor(100 * data.loaded / data.total));
    for (const notify of download.listeners) notify();
  });
  return cache.current = worker;
}

export function markRapfiReady(worker: Worker) {
  if (readyRapfiWorkers.has(worker)) return;
  readyRapfiWorkers.add(worker);
  for (const notify of downloads.get(worker)?.listeners ?? []) notify();
}

// A new position shares the original worker's inactivity deadline. Only bytes
// that actually arrived give every pending evaluation/move/hint more load time.
export function watchWorkerResponse(worker: Worker, fail: () => void, progress?: (percent: number | undefined) => void) {
  const download = downloads.get(worker);
  let timer: number;
  function arm() {
    window.clearTimeout(timer);
    const loading = download && !readyRapfiWorkers.has(worker);
    const remaining = loading ? Math.max(0, download.lastByteAt + ENGINE_LOAD_TIMEOUT - Date.now()) : SEARCH_TIMEOUT;
    timer = window.setTimeout(fail, remaining);
    progress?.(loading ? download.percent : undefined);
  }
  download?.listeners.add(arm);
  arm();
  return () => { window.clearTimeout(timer); download?.listeners.delete(arm); };
}

export function discardWorker(worker: Worker | null, cache: RapfiCache) {
  if (worker === cache.current) cache.current = null;
  worker?.terminate();
}

export type GomokuRates = { black: number; draw: number; white: number };
export function validGomokuRates(value: GomokuRates | null | undefined): value is GomokuRates {
  return !!value && [value.black, value.draw, value.white].every(rate => Number.isFinite(rate) && rate >= 0 && rate <= 1)
    && Math.abs(value.black + value.draw + value.white - 1) <= .001;
}

export function gomokuResultRates(state: GomokuState | null): GomokuRates | undefined {
  if (state?.result?.type === 'draw') return { black: 0, draw: 1, white: 0 };
  if (state?.result?.type === 'win') {
    const blackWon = state.result.winner === state.blackPlayer;
    return { black: blackWon ? 1 : 0, draw: 0, white: blackWon ? 0 : 1 };
  }
}

export function gomokuPositionKey(state: GomokuState) {
  return state.board.map(stone => stone === null ? '.' : stone === state.blackPlayer ? 'b' : 'w').join('');
}

type EvaluationScope = string | number | null;
type Evaluation = { scope: EvaluationScope; position: string; rates: GomokuRates | null };
type EvaluationReply = { requestId: number; purpose?: string; rates?: GomokuRates | null };

export function useGomokuEvaluation(state: GomokuState | null, cache: RapfiCache, scope: EvaluationScope, moves?: RefObject<GomokuPoint[]>) {
  const sequence = useRef(0);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [download, setDownload] = useState<{ position: string; scope: EvaluationScope; percent: number } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Two socket snapshots can represent the same position even when their timers or undo votes differ.
  const position = useMemo(() => state?.phase === 'playing' ? JSON.stringify({
    kind: state.kind, phase: state.phase, blackPlayer: state.blackPlayer, turn: state.turn,
    board: state.board, moveCount: state.moveCount, moves: state.moves,
  }) : null, [state]);

  useEffect(() => {
    if (position === null) return;
    const requestedPosition = position;
    const requestId = ++sequence.current;
    let active = true;
    let worker: Worker | undefined;
    let stopWatching: (() => void) | undefined;
    function detach() {
      stopWatching?.();
      worker?.removeEventListener('message', receive);
      worker?.removeEventListener('error', workerFailed);
    }
    function fail() {
      if (!active) return;
      detach();
      setEvaluation({ scope, position: requestedPosition, rates: null });
    }
    function workerFailed() {
      if (worker) discardWorker(worker, cache);
      fail();
    }
    function receive({ data }: MessageEvent<EvaluationReply>) {
      if (!active || data?.purpose !== 'evaluate' || data.requestId !== requestId) return;
      const rates = data.rates;
      if (!validGomokuRates(rates)) {
        if (worker && !worker.onmessage) discardWorker(worker, cache);
        fail();
        return;
      }
      detach();
      if (worker) markRapfiReady(worker);
      setEvaluation({ scope, position: requestedPosition, rates });
    }
    try {
      worker = getRapfiWorker(cache);
      worker.addEventListener('message', receive);
      worker.addEventListener('error', workerFailed);
      stopWatching = watchWorkerResponse(worker, workerFailed, percent => {
        if (!active) return;
        setDownload(current => {
          if (percent === undefined) return null;
          if (current?.position === position && current.scope === scope && current.percent === percent) return current;
          return { scope, position, percent };
        });
      });
      worker.postMessage({ purpose: 'evaluate', requestId, stateJson: position, moves: moves?.current });
    } catch {
      queueMicrotask(() => { if (active) workerFailed(); });
    }
    return () => { active = false; detach(); };
  }, [position, scope, moves, cache, attempt]);

  const previous = evaluation?.scope === scope ? evaluation : null;
  const pending = position !== null && previous?.position !== position;
  // Keep the last completed estimate on screen while the next move is evaluated.
  const rates = gomokuResultRates(state) ?? (pending ? previous?.rates ?? undefined : previous?.rates);
  const loadPercent = pending && download?.position === position && download.scope === scope ? download.percent : undefined;
  return { rates, pending, loadPercent, retry: () => { setEvaluation(null); setDownload(null); setAttempt(previous => previous + 1); } };
}
