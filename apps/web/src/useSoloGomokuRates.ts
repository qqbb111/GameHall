import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { GomokuState } from '@gamehall/game-core';
import type { GomokuPoint } from './solo-progress';
import { gomokuPositionKey, gomokuResultRates, validGomokuRates, type GomokuRates } from './useGomokuWinRate';

type Estimate = { round: number; position: string; rates: GomokuRates };
type EvaluationSession = { socketProof: string };

export function useSoloGomokuRates(state: GomokuState | null, moves: RefObject<GomokuPoint[]>, round: number,
  session: EvaluationSession | null | undefined, sessionLoading: boolean, refreshSession?: () => void) {
  const position = useMemo(() => state?.phase === 'playing' ? gomokuPositionKey(state) : null, [state]);
  const [latest, setLatest] = useState<Estimate | null>(null);
  const [failed, setFailed] = useState<{ state: GomokuState; round: number; session: EvaluationSession; needsSession: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!state || position === null || !session) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    let active = true;
    const body = JSON.stringify({ moves: moves.current });
    void (async () => {
      let needsSession = false;
      try {
        const response = await fetch('/api/practice/gomoku/odds', {
          method: 'POST', credentials: 'same-origin', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-gamehall-socket-proof': session.socketProof }, body,
        });
        needsSession = response.status === 401;
        if (!response.ok) throw new Error('Evaluation unavailable');
        const reply = await response.json();
        if (controller.signal.aborted || reply?.position !== position || reply.finished || !validGomokuRates(reply.rates)) {
          throw new Error('Invalid evaluation');
        }
        if (active) {
          setLatest({ round, position, rates: reply.rates });
          setFailed(null);
        }
      } catch {
        if (active) setFailed({ state, round, session, needsSession });
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [state, position, round, moves, session, attempt]);

  const previous = latest?.round === round ? latest : null;
  const exact = previous?.position === position;
  const rejection = failed?.state === state && failed.round === round && failed.session === session ? failed : null;
  const unavailable = position !== null && !exact && (session ? !!rejection : !sessionLoading);
  return {
    rates: gomokuResultRates(state) ?? (unavailable ? null : position === null ? undefined : previous?.rates),
    pending: position !== null && !unavailable && !exact,
    retry: () => {
      if (!session || rejection?.needsSession) { refreshSession?.(); return; }
      setFailed(null);
      setAttempt(previousAttempt => previousAttempt + 1);
    },
  };
}
