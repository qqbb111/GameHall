import { useEffect, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';
import { newPokerHandFrames, pokerPresentationFrames, pokerSeatActions, type PokerSnapshot, type TableFrame } from './poker-presentation';

export function usePokerPresentation(latest: PokerSnapshot | null, snapshots: readonly PokerSnapshot[], scope: string, available: boolean, initialDeal: boolean) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const playing = available && !reducedMotion;
  const [sequence, setSequence] = useState(() => ({ latest, scope, playing, frames: latest && playing && initialDeal ? newPokerHandFrames(latest) : [] }));
  if (scope !== sequence.scope || playing !== sequence.playing || latest?.version !== sequence.latest?.version) {
    let frames: TableFrame[] = [];
    if (playing && latest && sequence.playing) {
      if (!sequence.latest || scope !== sequence.scope) frames = initialDeal ? newPokerHandFrames(latest) : [];
      else if (latest.version > sequence.latest.version) {
        let current = sequence.latest;
        const incoming = snapshots.filter(({ version }) => version > current.version && version < latest.version);
        frames = [...sequence.frames];
        for (const next of [...incoming, latest]) {
          const nextFrames = pokerPresentationFrames(current, next);
          if (!nextFrames) { frames = []; break; }
          frames.push(...nextFrames);
          current = next;
        }
      }
    }
    setSequence({ latest, scope, playing, frames });
  }

  const frame = playing && sequence.scope === scope ? sequence.frames[0] : undefined;
  useEffect(() => {
    if (!frame) return;
    const timer = window.setTimeout(() => setSequence((current) => current.frames[0] === frame ? { ...current, frames: current.frames.slice(1) } : current), frame.ms);
    return () => window.clearTimeout(timer);
  }, [frame]);
  return { locked: Boolean(frame), frame, stable: latest ? { id: String(latest.version), seatActions: pokerSeatActions(latest.view) } : undefined };
}
