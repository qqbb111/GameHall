import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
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

type EvaluationScope = string | number | null;
type Evaluation = { scope: EvaluationScope; position: string; rates: GomokuRates | null };
type EvaluationReply = { requestId: number; purpose?: string; rates?: GomokuRates | null };

export function useGomokuEvaluation(state: GomokuState | null, cache: RapfiCache, scope: EvaluationScope, moves?: RefObject<GomokuPoint[]>) {
  const sequence = useRef(0);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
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
      if (worker) readyRapfiWorkers.add(worker);
      setEvaluation({ scope, position: requestedPosition, rates });
    }
    try {
      worker = getRapfiWorker(cache);
      worker.addEventListener('message', receive);
      worker.addEventListener('error', workerFailed);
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
  return { rates, pending, retry: () => { setEvaluation(null); setAttempt(previous => previous + 1); } };
}
