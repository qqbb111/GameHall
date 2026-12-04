import { useEffect, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';
import { newPokerHandFrames, pokerDesktopQuery, pokerPresentationFrames, pokerSeatActions, type PokerSnapshot, type TableFrame } from './poker-presentation';

export function usePokerPresentation(latest: PokerSnapshot | null, snapshots: readonly PokerSnapshot[], scope: string, available: boolean, initialDeal: boolean) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const desktop = useMediaQuery(pokerDesktopQuery);
  const playing = available && !reducedMotion;
  const [sequence, setSequence] = useState(() => ({ latest, scope, playing, desktop, frames: latest && playing && initialDeal ? newPokerHandFrames(latest, desktop) : [] }));
  if (scope !== sequence.scope || playing !== sequence.playing || desktop !== sequence.desktop || latest?.version !== sequence.latest?.version) {
    let frames: TableFrame[] = [];
    if (playing && latest && sequence.playing && desktop === sequence.desktop) {
      if (!sequence.latest || scope !== sequence.scope) frames = initialDeal ? newPokerHandFrames(latest, desktop) : [];
      else if (latest.version > sequence.latest.version) {
        let current = sequence.latest;
        const incoming = snapshots.filter(({ version }) => version > current.version && version < latest.version);
        frames = [...sequence.frames];
        for (const next of [...incoming, latest]) {
          const nextFrames = pokerPresentationFrames(current, next, desktop);
          if (!nextFrames) { frames = []; break; }
          frames.push(...nextFrames);
          current = next;
        }
      }
    }
    setSequence({ latest, scope, playing, desktop, frames });
  }

  const frame = playing && sequence.scope === scope ? sequence.frames[0] : undefined;
  useEffect(() => {
    if (!frame) return;
    const timer = window.setTimeout(() => setSequence((current) => current.frames[0] === frame ? { ...current, frames: current.frames.slice(1) } : current), frame.ms);
    return () => window.clearTimeout(timer);
  }, [frame]);
  return { desktop, locked: Boolean(frame), frame, stable: latest ? { id: String(latest.version), seatActions: pokerSeatActions(latest.view) } : undefined };
}
