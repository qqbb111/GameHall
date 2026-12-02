// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PokerChipButton } from './PokerChipButton';

const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 30, clientY: 80 };
function renderChip() {
  const onAdjust = vi.fn();
  const onDrag = vi.fn();
  const props = { amount: 25, disabled: false, onAdjust, onDrag, children: '25' };
  const ui = render(createElement(PokerChipButton, props));
  return { ...ui, props, button: screen.getByRole('button'), onAdjust, onDrag };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('拨筹码控件', () => {
  it('长按连续拨入，抬手及随后原生点击均不会补一次', () => {
    const { button, onAdjust } = renderChip();
    fireEvent.pointerDown(button, pointer);
    act(() => vi.advanceTimersByTime(600));
    expect(onAdjust.mock.calls.map(([delta]) => delta)).toEqual([25, 25, 25]);
    fireEvent.pointerUp(button, pointer);
    fireEvent.click(button, { detail: 1 });
    act(() => vi.advanceTimersByTime(800));
    expect(onAdjust).toHaveBeenCalledTimes(3);
  });

  it('拖动跟手，取消或失焦清除跟手和继续计时', () => {
    const { button, onAdjust, onDrag } = renderChip();
    fireEvent.pointerDown(button, pointer);
    fireEvent.pointerMove(button, { ...pointer, clientX: 38, clientY: 62 });
    expect(onDrag).toHaveBeenLastCalledWith(25, { x: 38, y: 62 });
    fireEvent.pointerCancel(button, pointer);
    expect(onDrag).toHaveBeenLastCalledWith(25, null);
    fireEvent.pointerUp(button, pointer);
    act(() => vi.advanceTimersByTime(800));
    expect(onAdjust).not.toHaveBeenCalled();

    fireEvent.pointerDown(button, pointer);
    fireEvent.blur(window);
    act(() => vi.advanceTimersByTime(800));
    expect(onAdjust).not.toHaveBeenCalled();
  });

  it('拖动只在放手按方向拨动，换回合卸载会取消长按', () => {
    const { button, onAdjust, rerender, props } = renderChip();
    fireEvent.pointerDown(button, pointer);
    fireEvent.pointerMove(button, { ...pointer, clientY: 98 });
    act(() => vi.advanceTimersByTime(500));
    expect(onAdjust).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { ...pointer, clientY: 98 });
    fireEvent.click(button, { detail: 1 });
    expect(onAdjust).toHaveBeenCalledTimes(1);
    expect(onAdjust).toHaveBeenLastCalledWith(-25, { x: 30, y: 98 }, { x: 0, y: 0 });
    fireEvent.pointerDown(button, pointer);
    rerender(createElement(PokerChipButton, { ...props, key: 'next-turn' }));
    act(() => vi.advanceTimersByTime(1000));
    expect(onAdjust).toHaveBeenCalledTimes(1);
  });
});
