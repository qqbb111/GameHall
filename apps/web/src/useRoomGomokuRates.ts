import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { GomokuState } from '@gamehall/game-core';
import { discardWorker, gomokuResultRates, validGomokuRates, useGomokuEvaluation, type GomokuRates } from './useGomokuWinRate';

type Estimate = { ply: number; rates: GomokuRates; finished: boolean };

class RoomEstimates {
  constructor(readonly key: string | null) {}
  readonly positions = new Map<string, Estimate>();
  active: AbortController | null = null;
  last: Estimate | undefined;
  failed: string | undefined;
  legacy = false;

  cancel() {
    this.active?.abort();
    this.active = null;
  }

  retry() { this.failed = undefined; }

  async request(roomId: string, position: string, ply: number, refresh: () => void) {
    if (this.active || this.failed === position) return;
    const controller = new AbortController();
    this.active = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const url = `/api/rooms/${encodeURIComponent(roomId)}/gomoku/odds?ply=${ply}`;
      const res = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
      const reply = await res.json();
      if (this.active !== controller) return;
      // A previously launched temporary server may still serve the new web bundle.
      if (res.status === 404 && reply?.error === 'NOT_FOUND') {
        this.legacy = true;
      } else if (res.ok && reply?.position === position && !reply.finished && validGomokuRates(reply.rates)) {
        this.remember(position, { ply, rates: reply.rates, finished: false });
      } else {
        this.failed = position;
      }
    } catch {
      if (this.active === controller) this.failed = position;
    } finally {
      window.clearTimeout(timeout);
      if (this.active === controller) {
        this.active = null;
        refresh();
      }
    }
  }

  remember(position: string, estimate: Estimate) {
    if (this.positions.size >= 226) this.positions.delete(this.positions.keys().next().value!);
    this.positions.set(position, estimate);
    this.last = estimate;
    this.failed = undefined;
  }
}

export function useRoomGomokuRates(state: GomokuState | null, roomId: string | null, tableKey: string | null) {
  const table = useMemo(() => new RoomEstimates(tableKey), [tableKey]);
  const [revision, refresh] = useReducer(value => value + 1, 0);
  const position = useMemo(() => state?.board.map(stone => stone === null ? '.' : stone === state.blackPlayer ? 'b' : 'w').join(''), [state]);
  const ply = state?.moveCount ?? 0;
  const verdict = useMemo(() => {
    const rates = gomokuResultRates(state);
    return rates ? { ply, rates, finished: true } : undefined;
  }, [state, ply]);
  const cached = position ? table.positions.get(position) : undefined;

  useEffect(() => () => table.cancel(), [table]);
  // Finish an in-flight request even if several moves arrive. On completion,
  // request the newest position; a slow connection still gets a first estimate.
  useEffect(() => {
    if (roomId && position && !verdict && !cached && !table.legacy) {
      void table.request(roomId, position, ply, refresh);
    }
  }, [table, position, ply, roomId, cached, verdict, revision]);

  const worker = useRef<Worker | null>(null);
  useEffect(() => () => discardWorker(worker.current, worker), [table]);
  const local = useGomokuEvaluation(table.legacy && !cached && !verdict ? state : null, worker, table.key);
  useEffect(() => {
    if (table.legacy && position && !cached && !verdict && !local.pending && local.rates) {
      table.remember(position, { ply, rates: local.rates, finished: false });
      refresh();
    }
  }, [table, position, ply, cached, verdict, local.pending, local.rates]);

  const exact = verdict ?? cached;
  const [displayed, setDisplayed] = useState<{ table: RoomEstimates; estimate: Estimate } | null>(null);
  if (exact && displayed?.estimate !== exact) setDisplayed({ table, estimate: exact });
  const sample = exact ?? (displayed?.table === table ? displayed.estimate : table.last);
  const failed = !!position && !exact && (table.failed === position || (table.legacy && local.rates === null && !local.pending));
  const pending = !!position && !exact && !failed;
  return {
    rates: failed ? null : sample?.rates, pending, finished: sample?.finished ?? false,
    loadPercent: table.legacy ? local.loadPercent : undefined,
    previousPly: pending ? sample?.ply : undefined,
    retry: () => {
      table.retry();
      if (table.legacy) local.retry();
      refresh();
    },
  };
}
