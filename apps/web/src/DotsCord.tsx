import { useLayoutEffect, useRef, type RefObject } from 'react';

// The atlas has four cords (blue/red, then both with last-move stitches)
// and two lighting directions. Only the moving cord needs a canvas.
function pull(context: CanvasRenderingContext2D, image: HTMLImageElement, mine: boolean, vertical: boolean, t: number) {
  const w = image.naturalWidth / 4, h = image.naturalHeight / 2;
  const start = w * ((mine ? 0 : 1) + (t >= .75 ? 2 : 0));
  const length = 156 * (1 - (1 - Math.min(1, t / .75)) ** 1.8);
  const sag = t < .69 ? 5 * Math.sin(Math.PI * t / .69) : -1.55 * Math.sin(Math.PI * (t - .69) / .31);
  const curve = (x: number) => sag * Math.sin(x * Math.PI / length);
  context.clearRect(0, -16, 156, 32);
  if (length < 5) return;
  context.save();
  if (length < 148) {
    context.beginPath();
    context.moveTo(0, -16);
    context.lineTo(length - 5, -16);
    context.arc(length - 5, 0, 5, -Math.PI / 2, Math.PI / 2);
    context.lineTo(length - 5, 16);
    context.lineTo(0, 16);
    context.clip();
  }
  for (let x = 0; x < length; x += 8) {
    const end = Math.min(length, x + 8), size = end - x;
    context.save();
    context.transform(1, (curve(end) - curve(x)) / size, 0, 1, x, curve(x));
    context.drawImage(image, start + w * x / 156, vertical ? h : 0, w * size / 156, h, 0, -16, size, 32);
    context.restore();
  }
  context.restore();
}

export function DotsCord({ texture, mine, vertical, moving }: {
  texture: RefObject<HTMLImageElement | null>; mine: boolean; vertical: boolean; moving: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !moving) return;
    const img = texture.current;
    if (!img?.complete || !img.naturalWidth) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(3, 0, 0, 3, 0, 48);
    const start = performance.now();
    let frame = 0;
    const tick = (time: number) => {
      const t = Math.max(0, time - start) / 218;
      if (t >= 1) {
        el.hidden = true;
        return;
      }
      pull(ctx, img, mine, vertical, t);
      frame = requestAnimationFrame(tick);
    };
    el.hidden = false;
    tick(start);
    return () => cancelAnimationFrame(frame);
  }, [texture, mine, moving, vertical]);
  return <span className="dots-cord" aria-hidden="true">
    {moving && <canvas ref={canvas} width={468} height={96} hidden />}
  </span>;
}
