export const sceneDuration = 900;

export type SceneTransition = {
  startedAt: number;
  update: (elapsed: number) => void;
};

export type CopyFrame = { y: number; opacity: number };

const fadeIn = (elapsed: number, start: number, end: number) => {
  const t = Math.max(0, Math.min(1, (elapsed - start) / (end - start)));
  return t * t * (3 - 2 * t);
};

export const settledCopy = (): CopyFrame[] => Array.from({ length: 4 }, () => ({ y: 0, opacity: 1 }));

export function copyEntrance(elapsed: number, from?: CopyFrame[]) {
  return [260, 260, 318, 355].map((start, i) => {
    const progress = fadeIn(elapsed, from ? 0 : start, sceneDuration);
    const initial = from?.[i] ?? { y: 12, opacity: 0 };
    return { y: initial.y * (1 - progress), opacity: initial.opacity + (1 - initial.opacity) * progress };
  });
}

export function copyDeparture(elapsed: number, from: CopyFrame[]) {
  const progress = fadeIn(elapsed, 0, 180);
  return from.map(({ y, opacity }) => ({ y: y - 7 * progress, opacity: opacity * (1 - progress) }));
}
