import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applyReversiAction, createReversiState } from '@gamehall/game-core';
import { ReversiGame } from './ReversiGame';

describe('黑白棋棋盘', () => {
  it('标明合法步与棋子数量，点击合法格提交，非当前回合拒绝操作', () => {
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const state = createReversiState(0);
    const { rerender } = render(<ReversiGame state={state} mySeat={0} active onAction={onAction} />);
    expect(screen.getByRole('group', { name: '你，黑棋，先手，2 枚' })).toBeVisible();
    expect(screen.getByRole('group', { name: '好友，白棋，后手，2 枚' })).toBeVisible();
    fireEvent.click(screen.getByRole('gridcell', { name: '第 3 行第 4 列，空位，可落子' }));
    expect(onAction).toHaveBeenCalledWith({ type: 'placeDisc', row: 2, col: 3 });
    fireEvent.click(screen.getByRole('gridcell', { name: '第 1 行第 1 列，空位' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    rerender(<ReversiGame state={{ ...state, turn: 1 }} mySeat={0} active onAction={onAction} />);
    expect(screen.getByRole('gridcell', { name: '第 3 行第 4 列，空位' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('G7 只抬起将翻转的六子，移开即复原，落子后比分和上一手同步更新', () => {
    let state = createReversiState(0);
    for (const i of [44, 29, 22, 43, 42, 37, 19, 51, 21, 20, 59, 38, 30, 34, 46, 53, 12, 39, 25, 50, 52, 31, 18, 60, 57, 11, 4, 58]) {
      const result = applyReversiAction(state, state.turn, { type: 'placeDisc', row: Math.floor(i / 8), col: i % 8 });
      if (!result.ok) throw new Error('invalid move');
      state = result.state;
    }
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const { container, rerender } = render(<ReversiGame state={state} mySeat={0} active onAction={onAction} />);
    const target = screen.getByRole('gridcell', { name: '第 7 行第 7 列，空位，可落子' });
    const raised = () => Array.from(container.querySelectorAll<HTMLElement>('.target')).map(cell => Number(cell.dataset.index));
    expect(container.querySelector('.landing')).toBeNull();
    fireEvent.pointerOver(target, { pointerType: 'mouse' });
    expect(raised()).toEqual([30, 38, 46, 51, 52, 53]);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.pointerOut(target, { pointerType: 'mouse' });
    expect(raised()).toEqual([]);
    fireEvent.click(target);
    const result = applyReversiAction(state, 0, onAction.mock.calls[0]![0]);
    if (!result.ok) throw new Error('expected a valid move');
    rerender(<ReversiGame state={result.state} mySeat={0} active onAction={onAction} />);
    expect(target).toHaveClass('is-last', 'landing');
    expect(container.querySelectorAll('.turning')).toHaveLength(6);
    expect(screen.getByRole('group', { name: `你，黑棋，先手，${state.counts[0] + 7} 枚` })).toBeVisible();
    expect(screen.getByRole('group', { name: `好友，白棋，后手，${state.counts[1] - 6} 枚` })).toBeVisible();
    rerender(<ReversiGame state={{ ...result.state }} mySeat={0} active onAction={onAction} />);
    expect(container.querySelector('.landing, .turning')).toBeNull();
    rerender(<ReversiGame state={state} mySeat={0} active onAction={onAction} />);
    expect(container.querySelector('.landing, .turning')).toBeNull();
  });

  it('提示使用当前玩家的棋色，等待服务器确认时不再预览或接受落子', () => {
    const state = createReversiState(1);
    const onAction = vi.fn();
    const props = { state, mySeat: 1, active: true, onAction, hintCell: { row: 2, col: 3 } } as const;
    const { container, rerender } = render(<ReversiGame {...props} />);
    expect(screen.getByText('建议 D3')).toBeVisible();
    expect(screen.getByText('可翻 1 枚')).toBeVisible();
    expect(container.querySelector('.is-hint .black')).toBeVisible();
    expect(container.querySelector('.target .white')).toBeVisible();
    const cell = screen.getByRole('gridcell', { name: /建议落点/ });
    rerender(<ReversiGame {...props} actionPending />);
    expect(screen.getByText('正在确认你的操作')).toBeVisible();
    expect(container.querySelector('.target, .is-hint')).toBeNull();
    fireEvent.click(cell);
    expect(onAction).not.toHaveBeenCalled();
  });
});
