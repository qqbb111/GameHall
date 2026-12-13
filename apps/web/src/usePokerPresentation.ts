import { useEffect, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';
import { newPokerHandFrames, pokerDesktopQuery, pokerPortraitQuery, pokerShortLandscapeQuery, pokerPresentationFrames, pokerSeatActions, type PokerSnapshot, type TableFrame } from './poker-presentation';

export function usePokerPresentation(latest: PokerSnapshot | null, snapshots: readonly PokerSnapshot[], scope: string, available: boolean, initialDeal: boolean) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const desktop = useMediaQuery(pokerDesktopQuery);
  const portrait = useMediaQuery(pokerPortraitQuery);
  const shortLandscape = useMediaQuery(pokerShortLandscapeQuery);
  const layout = desktop ? 'desktop' : portrait ? 'portrait' : shortLandscape ? 'short-landscape' : 'landscape';
  const playing = available && !reducedMotion;
  const [sequence, setSequence] = useState(() => ({ latest, scope, playing, layout, frames: latest && playing && initialDeal ? newPokerHandFrames(latest) : [] }));
  if (scope !== sequence.scope || playing !== sequence.playing || layout !== sequence.layout || latest?.version !== sequence.latest?.version) {
    let frames: TableFrame[] = [];
    if (playing && latest && sequence.playing && layout === sequence.layout) {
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
    setSequence({ latest, scope, playing, layout, frames });
  }

  const frame = playing && sequence.layout === layout && sequence.scope === scope ? sequence.frames[0] : undefined;
  useEffect(() => {
    if (!frame) return;
    const timer = window.setTimeout(() => setSequence((current) => current.frames[0] === frame ? { ...current, frames: current.frames.slice(1) } : current), frame.ms);
    return () => window.clearTimeout(timer);
  }, [frame]);
  // Only skip the payout of the confirmed hand. Never discard later snapshots.
  const finishPayout = frame?.view.lastHandResult && frame.view.handNumber === latest?.view.handNumber
    ? () => setSequence(current => current.scope === scope && current.latest?.view.handNumber === frame.view.handNumber
      ? { ...current, frames: [] } : current)
    : undefined;
  return { locked: Boolean(frame), finishPayout, frame, stable: latest ? { id: String(latest.version), seatActions: pokerSeatActions(latest.view) } : undefined };
}
