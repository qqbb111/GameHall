import { render } from '@testing-library/react';
import type { Points, Scene } from 'three';
import { expect, it, onTestFinished, vi } from 'vitest';
import LobbyPointCloud from './LobbyPointCloud';

const paint = vi.hoisted(() => vi.fn<(scene: Scene) => void>());
vi.mock('three', async (importOriginal) => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    setClearColor() {}
    setSize() {}
    getPixelRatio() { return 1; }
    getContext() { return { isContextLost: () => false }; }
    render = paint;
    dispose() {}
  },
}));

function stage() {
  const motion = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', (query: string) => query.includes('reduced-motion') ? motion : new EventTarget());
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.closest('.point-lobby') ? new DOMRect(500, 100, 600, 400) : new DOMRect(0, 100, 600, 400);
  });
  let tick: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { tick = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { tick = undefined; });
  onTestFinished(() => { paint.mockClear(); vi.unstubAllGlobals(); });
  const cloud = () => paint.mock.calls.at(-1)![0].children[0] as Points;
  const { container, rerender, unmount } = render(<div className="point-lobby">
    <button id="enter">进入游戏</button><LobbyPointCloud game="reversi" />
  </div>);
  const canvas = container.querySelector('canvas')!;
  const enter = () => rerender(<section className="cloud-waiting">
    <div className="game-lounge"><LobbyPointCloud game="reversi" waiting /></div>
  </section>);
  return { canvas, container, cloud, enter, unmount, motion, frame: (now: number) => tick?.(now) };
}

it('glides the intact board on the same canvas and retires the inert lobby copy before landing', () => {
  const { canvas, container, cloud, enter, frame } = stage();
  const positions = cloud().geometry.getAttribute('position').array.slice();
  enter();
  expect(container.querySelector('canvas')).toBe(canvas);
  expect(canvas.style.translate).toBe('500px 0px');
  const copy = container.querySelector<HTMLElement>('.leaving-lobby')!;
  expect(copy.inert).toBe(true);
  expect(copy.querySelector('[id],canvas')).toBeNull();
  for (let now = 10; now <= 670; now += 60) {
    frame(now);
    if (now === 250) {
      const [x, y] = canvas.style.translate.split(' ').map(parseFloat);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(500);
      expect(y).toBeLessThan(0);
      expect(copy.isConnected).toBe(false);
      expect(cloud().geometry.getAttribute('position').array).toEqual(positions);
    }
  }
  expect(container.querySelector('[data-arriving]')).toBeNull();
  expect(canvas.style.translate).toBe('');
  expect(canvas.style.width).toBe('');
  const yaw = cloud().rotation.y;
  document.dispatchEvent(new MouseEvent('pointermove', { clientX: 1100, clientY: 500 }));
  frame(670);
  expect(cloud().rotation.y).toBeCloseTo(yaw, 7);
});

it('clears the outgoing page if reduced motion is enabled during entry', () => {
  const { enter, container, motion, canvas } = stage();
  enter();
  expect(container.querySelector('[data-arriving]')).not.toBeNull();
  motion.matches = true;
  motion.dispatchEvent(new Event('change'));
  expect(container.querySelector('[data-arriving],.leaving-lobby')).toBeNull();
  expect(canvas.style.translate).toBe('');
  expect(canvas.style.height).toBe('');
});

it('cancels rendering when leaving mid-flight', () => {
  const { enter, frame, unmount } = stage();
  enter();
  frame(10);
  unmount();
  paint.mockClear();
  frame(40);
  expect(paint).not.toHaveBeenCalled();
});
