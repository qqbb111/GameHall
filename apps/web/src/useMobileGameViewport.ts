import { useLayoutEffect } from 'react';

type Tap = { x: number; y: number; time: number };

const interactive = 'button, input, select, textarea, a[href], summary, [contenteditable], dialog, [popover], .room-sidebar, .poker-payout-groups';
const viewportSetting = /^(?:user-scalable|maximum-scale|viewport-fit)\s*=/i;
const near = (first: Tap, second: Tap, distance: number) => Math.hypot(first.x - second.x, first.y - second.y) <= distance;

export function useGameLayoutAttribute(active: boolean, lockAttribute: 'data-poker-viewport' | 'data-gomoku-practice-viewport') {
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const previousLock = root.getAttribute(lockAttribute);
    root.setAttribute(lockAttribute, '');
    return () => {
      if (previousLock === null) root.removeAttribute(lockAttribute);
      else root.setAttribute(lockAttribute, previousLock);
    };
  }, [active, lockAttribute]);
}

export function useMobileGameViewport(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const previousContent = viewport?.getAttribute('content');
    if (viewport) {
      const base = (previousContent ?? 'width=device-width, initial-scale=1.0')
        .split(',').map((entry) => entry.trim()).filter((entry) => entry && !viewportSetting.test(entry));
      viewport.content = [...base, 'maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover'].join(', ');
    }

    let started: Tap | undefined;
    let tapped: Tap | undefined;
    function stopGesture(event: Event) {
      if (event.cancelable) event.preventDefault();
    }
    function touchStart(event: TouchEvent) {
      started = undefined;
      if (event.touches.length > 1) {
        tapped = undefined;
        stopGesture(event);
        return;
      }
      const touch = event.touches[0];
      if (touch && event.target instanceof Element && !event.target.closest(interactive)) {
        started = { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
      } else {
        tapped = undefined;
      }
    }
    function touchEnd(event: TouchEvent) {
      const touch = event.changedTouches[0];
      const end = touch && { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
      if (!started || !end || end.time - started.time > 300 || !near(started, end, 10)) {
        tapped = undefined;
      } else if (tapped && end.time - tapped.time <= 300 && near(tapped, end, 22)) {
        stopGesture(event);
        tapped = undefined;
      } else {
        tapped = end;
      }
      started = undefined;
    }
    function touchCancel() {
      tapped = undefined;
      started = undefined;
    }

    const nonPassive = { passive: false };
    document.addEventListener('touchstart', touchStart, nonPassive);
    document.addEventListener('touchend', touchEnd, nonPassive);
    document.addEventListener('touchcancel', touchCancel);
    document.addEventListener('gesturestart', stopGesture, nonPassive);
    document.addEventListener('gesturechange', stopGesture, nonPassive);
    return () => {
      document.removeEventListener('touchstart', touchStart);
      document.removeEventListener('touchend', touchEnd);
      document.removeEventListener('touchcancel', touchCancel);
      document.removeEventListener('gesturestart', stopGesture);
      document.removeEventListener('gesturechange', stopGesture);
      if (viewport && previousContent !== undefined) {
        if (previousContent === null) viewport.removeAttribute('content');
        else viewport.content = previousContent;
      }
    };
  }, [active]);
}
