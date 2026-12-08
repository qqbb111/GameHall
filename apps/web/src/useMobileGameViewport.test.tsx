import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useMobileGameViewport } from './useMobileGameViewport';

function dispatchTouch(target: HTMLElement, eventName: string, count = 1, x = 20, y = 30) {
  const event = new Event(eventName, { bubbles: true, cancelable: true });
  const touches = Array.from({ length: count }, () => ({ clientX: x, clientY: y }));
  Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: touches } });
  target.dispatchEvent(event);
  return event;
}

it('locks only the active mobile poker viewport and restores gestures and metadata on exit', () => {
  const viewport = document.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1, maximum-scale = 3, user-scalable = yes, viewport-fit=contain';
  const table = document.createElement('section');
  const button = document.createElement('button');
  const picker = document.createElement('dialog');
  document.head.append(viewport);
  document.body.append(table);
  table.append(button, picker);
  const view = renderHook(({ active }) => useMobileGameViewport(active, 'data-poker-viewport'), { initialProps: { active: true } });
  try {
    expect(document.documentElement).toHaveAttribute('data-poker-viewport');
    expect(viewport.content).toBe('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
    expect(dispatchTouch(table, 'touchstart', 2).defaultPrevented).toBe(true);
    const pinch = new Event('gesturestart', { bubbles: true, cancelable: true });
    table.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);

    dispatchTouch(table, 'touchstart');
    expect(dispatchTouch(table, 'touchend').defaultPrevented).toBe(false);
    dispatchTouch(table, 'touchstart');
    expect(dispatchTouch(table, 'touchend').defaultPrevented).toBe(true);

    dispatchTouch(picker, 'touchstart');
    expect(dispatchTouch(picker, 'touchend', 1, 20, 50).defaultPrevented).toBe(false);
    for (let tap = 0; tap < 2; tap += 1) {
      dispatchTouch(button, 'touchstart');
      expect(dispatchTouch(button, 'touchend').defaultPrevented).toBe(false);
    }

    view.rerender({ active: false });
    expect(document.documentElement).not.toHaveAttribute('data-poker-viewport');
    expect(viewport.content).toBe('width=device-width, initial-scale=1, maximum-scale = 3, user-scalable = yes, viewport-fit=contain');
    expect(dispatchTouch(table, 'touchstart', 2).defaultPrevented).toBe(false);
  } finally {
    view.unmount();
    viewport.remove();
    table.remove();
  }
});
