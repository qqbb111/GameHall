import { render, waitFor } from '@testing-library/react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RoomEntrance } from './RoomEntrance';

function watchMotion(reduced = false) {
  vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const calls = new Map<Element, { frames: Keyframe[]; timing: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }>();
  const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value(this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const animation = { frames, timing, cancel: vi.fn(), finished: Promise.resolve() };
      calls.set(this, animation);
      return animation;
    },
  });
  onTestFinished(() => {
    if (original) Object.defineProperty(Element.prototype, 'animate', original);
    else Reflect.deleteProperty(Element.prototype, 'animate');
    vi.unstubAllGlobals();
  });
  return { calls, drawImage };
}

function room(waiting: boolean, poker = false) {
  return <RoomEntrance waiting={waiting} practice={!waiting} poker={poker}>
    {waiting ? <div className="cloud-waiting"><div className="game-lounge"><div className="lounge-cloud"><canvas /></div></div></div>
      : poker ? <div className="poker-stage"><div className="board" /></div>
        : <main className="gomoku-room solo-gomoku"><p role="status">正在读取上次练习…</p></main>}
  </RoomEntrance>;
}

it('retires the cloud on the waiting backdrop before revealing even a loading practice page', async () => {
  const { calls } = watchMotion();
  const { container, rerender } = render(room(true));
  rerender(room(false));
  const backdrop = container.querySelector('.room-departure')!;
  expect(backdrop).toHaveAttribute('aria-hidden', 'true');
  expect(document.querySelector('body > canvas')).toBeNull();
  const cloud = calls.get(backdrop.querySelector('canvas')!)!;
  expect(cloud.frames.at(-1)).toMatchObject({ opacity: 0 });
  expect(cloud.timing.fill).toBe('both');
  const reveal = calls.get(backdrop)!;
  expect(reveal.frames[0]).toMatchObject({ opacity: 1 });
  expect(reveal.timing.fill).toBe('both');
  expect(reveal.timing.delay).toBeGreaterThanOrEqual(cloud.timing.duration as number);
  await waitFor(() => expect(backdrop).not.toBeInTheDocument());
});

it('shows the waiting surface on the first frame after leaving the board', () => {
  const { calls } = watchMotion();
  const { container, rerender } = render(room(false));
  rerender(room(true));
  const fade = calls.get(container.querySelector('.cloud-waiting')!)!;
  expect(fade.frames[0]?.opacity).toBeGreaterThan(0);
  expect(fade.frames.at(-1)?.opacity).toBe(1);
});

it('reverses an in-flight fade without exposing a bright frame or leaving a stale cloud', () => {
  const { calls } = watchMotion();
  const { container, rerender } = render(room(true));
  rerender(room(false));
  const backdrop = container.querySelector<HTMLElement>('.room-departure')!;
  backdrop.style.opacity = '0.65';
  rerender(room(true));
  expect(calls.get(backdrop)?.cancel).toHaveBeenCalledOnce();
  expect(backdrop).not.toBeInTheDocument();
  const lounge = container.querySelector('.cloud-waiting')!;
  expect(calls.get(lounge)?.frames[0]).toMatchObject({ opacity: .65 });
  expect(container.querySelectorAll('canvas')).toHaveLength(1);
  window.dispatchEvent(new Event('resize'));
  expect(calls.get(lounge)?.cancel).toHaveBeenCalledOnce();
});

it('skips both the snapshot and the fade for reduced motion', () => {
  const { calls, drawImage } = watchMotion(true);
  const { container, rerender } = render(room(true));
  rerender(room(false));
  expect(container.querySelector('.room-departure')).toBeNull();
  expect(drawImage).not.toHaveBeenCalled();
  expect(calls.size).toBe(0);
});

it('keeps the direct cloud flight to the poker board', () => {
  const { calls } = watchMotion();
  const { container, rerender, unmount } = render(room(true, true));
  rerender(room(false, true));
  expect(container.querySelector('.room-departure')).toBeNull();
  const cloud = container.querySelector('canvas')!;
  expect(calls.get(cloud)?.frames.at(-1)?.transform).toContain('translate');
  unmount();
  expect(calls.get(cloud)?.cancel).toHaveBeenCalledOnce();
});
