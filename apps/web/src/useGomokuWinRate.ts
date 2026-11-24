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
type Evaluation = { position: string; rates: GomokuRates | null };
type EvaluationReply = { requestId: number; purpose?: string; rates?: GomokuRates | null };

function useGomokuEvaluation(state: GomokuState | null, cache: RapfiCache, moves?: RefObject<GomokuPoint[]>, roomKey?: string | null) {
  const sequence = useRef(0);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Two socket snapshots can represent the same position even when their timers or undo votes differ.
  const position = useMemo(() => state?.phase === 'playing' ? JSON.stringify({
    kind: state.kind, phase: state.phase, blackPlayer: state.blackPlayer, turn: state.turn,
    board: state.board, moveCount: state.moveCount, moves: state.moves, roomKey,
  }) : null, [state, roomKey]);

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
      setEvaluation({ position: requestedPosition, rates: null });
    }
    function workerFailed() {
      if (worker) discardWorker(worker, cache);
      fail();
    }
    function receive({ data }: MessageEvent<EvaluationReply>) {
      if (!active || data?.purpose !== 'evaluate' || data.requestId !== requestId) return;
      const rates = data.rates;
      if (!rates || ![rates.black, rates.draw, rates.white].every(rate => Number.isFinite(rate) && rate >= 0 && rate <= 1)
          || Math.abs(rates.black + rates.draw + rates.white - 1) > .001) {
        if (worker && !worker.onmessage) discardWorker(worker, cache);
        fail();
        return;
      }
      detach();
      if (worker) readyRapfiWorkers.add(worker);
      setEvaluation({ position: requestedPosition, rates });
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
  }, [position, moves, cache, attempt]);

  let rates = evaluation?.position === position ? evaluation?.rates : undefined;
  if (state?.result?.type === 'win') {
    const blackWon = state.result.winner === state.blackPlayer;
    rates = { black: blackWon ? 1 : 0, white: blackWon ? 0 : 1, draw: 0 };
  } else if (state?.result?.type === 'draw') rates = { black: 0, white: 0, draw: 1 };
  return { rates, retry: () => { setEvaluation(null); setAttempt(previous => previous + 1); } };
}

export function formatGomokuRate(rate: number, finished: boolean) {
  if (!finished && rate < .01) return '<1%';
  if (!finished && rate > .99) return '>99%';
  return `${Math.round(rate * 100)}%`;
}

export function useRoomGomokuRates(state: GomokuState | null, roomKey: string | null) {
  const cache = useRef<Worker | null>(null);
  useEffect(() => () => discardWorker(cache.current, cache), [roomKey]);
  return useGomokuEvaluation(state, cache, undefined, roomKey);
}

export function useGomokuWinRate(state: GomokuState | null, moves: RefObject<GomokuPoint[]>, cache: RapfiCache) {
  const { rates, retry } = useGomokuEvaluation(state, cache, moves);
  const label = state?.result?.type === 'draw' ? '和棋' : rates
    ? formatGomokuRate(state?.blackPlayer === 0 ? rates.black : rates.white, !!state?.result)
    : rates === null ? '重试' : '…';
  return { label, retry };
}
