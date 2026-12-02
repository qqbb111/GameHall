import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { chipGesture } from './poker-wager';

export type ChipPoint = { x: number; y: number };
const pointerPoint = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });

function clearTimers({ delay, interval }: { delay: number; interval: number }) {
  window.clearTimeout(delay);
  window.clearInterval(interval);
}

export function PokerChipButton({ amount, disabled, onAdjust, onDrag, children }: {
  amount: number; disabled: boolean; children: ReactNode;
  onAdjust: (delta: number, point: ChipPoint, bank: ChipPoint) => void;
  onDrag: (amount: number, point: ChipPoint | null) => void;
}) {
  const gesture = useRef<{ id: number; origin: ChipPoint; delay: number; interval: number; repeated: boolean; dragging: boolean } | null>(null);
  const adjust = useRef(onAdjust);
  const track = useRef(onDrag);
  useLayoutEffect(() => { adjust.current = onAdjust; track.current = onDrag; }, [onAdjust, onDrag]);

  const stop = useCallback(() => {
    const current = gesture.current;
    if (!current) return;
    clearTimers(current);
    gesture.current = null;
    if (current.dragging) track.current(amount, null);
  }, [amount]);
  useEffect(() => {
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, [stop]);
  useEffect(() => { if (disabled) stop(); }, [disabled, stop]);

  function center(button: HTMLButtonElement): ChipPoint {
    const rect = button.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    stop();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const bank = center(event.currentTarget);
    const current = { id: event.pointerId, origin: pointerPoint(event), delay: 0, interval: 0, repeated: false, dragging: false };
    const increase = () => {
      if (gesture.current !== current) return;
      current.repeated = true;
      adjust.current(amount, bank, bank);
    };
    current.delay = window.setTimeout(() => {
      increase();
      current.interval = window.setInterval(increase, 115);
    }, 360);
    gesture.current = current;
  }

  return <button type="button" className="poker-wager-chip" disabled={disabled} aria-label={`添加 ${amount} 筹码`}
    title={`点击或向上拨加 ${amount}，向下拨减 ${amount}`} onPointerDown={start}
    onPointerMove={event => {
      const current = gesture.current;
      if (!current || current.id !== event.pointerId) return;
      const point = pointerPoint(event);
      if (!current.dragging && Math.hypot(point.x - current.origin.x, point.y - current.origin.y) < 6) return;
      current.dragging = true;
      clearTimers(current);
      track.current(amount, point);
    }} onPointerUp={event => {
      const current = gesture.current;
      if (!current || current.id !== event.pointerId) return;
      const point = pointerPoint(event);
      const bank = center(event.currentTarget);
      const direction = chipGesture(point.y - current.origin.y, current.repeated);
      stop();
      if (direction) adjust.current(direction * amount, current.dragging ? point : bank, bank);
    }} onPointerCancel={stop} onLostPointerCapture={stop} onBlur={stop}
    onKeyDown={event => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const bank = center(event.currentTarget);
      adjust.current(event.key === 'ArrowDown' ? -amount : amount, bank, bank);
    }} onClick={event => {
      if (event.detail !== 0) return;
      const bank = center(event.currentTarget);
      adjust.current(amount, bank, bank);
    }}>
    {children}
  </button>;
}
