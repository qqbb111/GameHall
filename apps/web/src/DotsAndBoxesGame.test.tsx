import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applyDotsAndBoxesAction, createDotsAndBoxesState } from '@gamehall/game-core';
import { DotsAndBoxesGame } from './DotsAndBoxesGame';

describe('点格棋棋盘', () => {
  it('恢复终局按本方座位排列分数，不重播庆祝，认输以实际胜方为准', () => {
    const state = createDotsAndBoxesState(0);
    state.scores = [2, 3];
    const end = applyDotsAndBoxesAction(state, 1, { type: 'resign' });
    if (!end.ok) throw new Error('resign failed');
    const onAction = vi.fn();
    const { container, rerender } = render(<DotsAndBoxesGame state={end.state} mySeat={1} active={false} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '好友获胜，最终比分 3 比 2。查看棋盘' })).toBeVisible();
    expect(container.querySelector('.theirs .dots-prize')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看棋盘' }));
    rerender(<DotsAndBoxesGame state={{ ...end.state }} mySeat={1} active={false} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '查看结果' })).toBeVisible();
    expect(onAction).not.toHaveBeenCalled();
    rerender(<DotsAndBoxesGame key="resume" state={end.state} mySeat={0} active={false} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '你赢了，最终比分 2 比 3。查看棋盘' })).toBeVisible();
    expect(container.querySelector('.dots-paper, .is-revealing')).toBeNull();
  });

  it('空边可点击与键盘聚焦，已占边及非己方回合不可提交', () => {
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const state = createDotsAndBoxesState(0);
    const { rerender } = render(<DotsAndBoxesGame state={state} mySeat={0} active onAction={onAction} />);
    const first = screen.getByRole('button', { name: '横边，第 1 行第 1 列，可画' });
    expect(first).toBeEnabled();
    fireEvent.click(first);
    expect(onAction).toHaveBeenCalledWith({ type: 'drawEdge', orientation: 'H', row: 0, col: 0 });
    rerender(<DotsAndBoxesGame state={{ ...state, horizontal: [0, ...state.horizontal.slice(1)], edgeCount: 1, turn: 1 }} mySeat={0} active onAction={onAction} />);
    expect(screen.getByRole('button', { name: '横边，第 1 行第 1 列，已画' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '竖边，第 1 行第 1 列，可画' })).toBeDisabled();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('提示只高亮空边，棋盘只有一个 Tab 入口且方向键移动焦点', () => {
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const state = createDotsAndBoxesState(0);
    const { rerender } = render(<DotsAndBoxesGame state={state} mySeat={0} active opponentLabel="电脑"
      hintEdge={{ orientation: 'H', row: 0, col: 0 }} onAction={onAction} />);
    const first = screen.getByRole('button', { name: '横边，第 1 行第 1 列，可画' });
    expect(first).toHaveClass('is-hint');
    expect(document.querySelectorAll('.dots-edge[tabindex="0"]')).toHaveLength(1);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: '竖边，第 1 行第 2 列，可画' })).toHaveFocus();
    expect(document.querySelectorAll('.dots-edge[tabindex="0"]')).toHaveLength(1);
    expect(screen.getByRole('group', { name: '电脑，红叉，后手' })).toBeInTheDocument();
    rerender(<DotsAndBoxesGame state={state} mySeat={0} active opponentLabel="电脑" hintEdge={null} onAction={onAction} />);
    expect(first).not.toHaveClass('is-hint');
  });

  it('后手视角预告双格，得分只翻自己的牌，恢复与悔棋不重播', () => {
    let state = createDotsAndBoxesState(1);
    for (const [axis, row, col] of [['H', 0, 0], ['H', 1, 0], ['V', 0, 0], ['H', 0, 1], ['H', 1, 1], ['V', 0, 2]] as const) {
      const move = applyDotsAndBoxesAction(state, state.turn, { type: 'drawEdge', orientation: axis, row, col });
      if (!move.ok) throw new Error('invalid position');
      state = move.state;
    }
    const edge = { type: 'drawEdge', orientation: 'V', row: 0, col: 1 } as const;
    const result = applyDotsAndBoxesAction(state, 1, edge);
    if (!result.ok) throw new Error('invalid edge');
    const props = { mySeat: 1 as const, active: true, onAction: vi.fn() };
    const { container, rerender } = render(<DotsAndBoxesGame {...props} state={state} hintEdge={edge} />);
    expect(container.querySelectorAll('.dots-box.mine.preview')).toHaveLength(2);
    expect(screen.getByText('可得 2 分')).toBeInTheDocument();
    expect(container.querySelector('.dots-pad.turning')).toBeNull();
    rerender(<DotsAndBoxesGame {...props} state={result.state} />);
    expect(container.querySelectorAll('.dots-box.mine.is-new')).toHaveLength(2);
    expect(container.querySelector('.dots-player.mine .dots-pad.turning')).not.toBeNull();
    expect(container.querySelector('.dots-player.theirs .dots-pad.turning')).toBeNull();
    expect(container.querySelector('.dots-edge.mine.is-last')).not.toBeNull();
    rerender(<DotsAndBoxesGame {...props} state={state} />);
    expect(container.querySelector('.dots-pad.turning, .dots-box.is-new')).toBeNull();
    rerender(<DotsAndBoxesGame key="resume" {...props} state={result.state} />);
    expect(container.querySelectorAll('.dots-box.mine')).toHaveLength(2);
    expect(container.querySelector('.dots-pad.turning, .dots-box.is-new')).toBeNull();
  });

  it('键盘画边经过待提交和电脑回合后续接空边，离开棋盘则不夺回焦点', async () => {
    let resolve!: () => void;
    const onAction = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    const initial = createDotsAndBoxesState(0);
    const { rerender } = render(<><DotsAndBoxesGame state={initial} mySeat={0} active onAction={onAction} /><button>提示一步</button></>);
    const first = screen.getByRole('button', { name: '横边，第 1 行第 1 列，可画' });
    first.focus();
    fireEvent.keyDown(first, { key: 'Enter' });
    fireEvent.click(first);
    expect(first).toBeDisabled();
    expect(onAction).toHaveBeenCalledTimes(1);
    const human = applyDotsAndBoxesAction(initial, 0, { type: 'drawEdge', orientation: 'H', row: 0, col: 0 });
    if (!human.ok) throw new Error('human move failed');
    rerender(<><DotsAndBoxesGame state={human.state} mySeat={0} active onAction={onAction} /><button>提示一步</button></>);
    act(() => { first.blur(); });
    await act(async () => resolve());
    expect(onAction).toHaveBeenCalledTimes(1);
    const computer = applyDotsAndBoxesAction(human.state, 1, { type: 'drawEdge', orientation: 'H', row: 0, col: 1 });
    if (!computer.ok) throw new Error('computer move failed');
    rerender(<><DotsAndBoxesGame state={computer.state} mySeat={0} active onAction={onAction} /><button>提示一步</button></>);
    await waitFor(() => expect(screen.getByRole('button', { name: '竖边，第 1 行第 1 列，可画' })).toHaveFocus());
    expect(onAction).toHaveBeenCalledTimes(1);
    screen.getByRole('button', { name: '提示一步' }).focus();
    rerender(<><DotsAndBoxesGame state={{ ...computer.state, turn: 1 }} mySeat={0} active onAction={onAction} /><button>提示一步</button></>);
    rerender(<><DotsAndBoxesGame state={computer.state} mySeat={0} active onAction={onAction} /><button>提示一步</button></>);
    expect(screen.getByRole('button', { name: '提示一步' })).toHaveFocus();
  });

  it('封格同回合移到相邻空边，暂停或终局不提交', async () => {
    let state = createDotsAndBoxesState(0);
    for (const [actor, edge] of [[0, { orientation: 'H', row: 0, col: 0 }], [1, { orientation: 'V', row: 0, col: 0 }],
      [0, { orientation: 'H', row: 1, col: 0 }], [1, { orientation: 'H', row: 0, col: 1 }]] as const) {
      const next = applyDotsAndBoxesAction(state, actor, { type: 'drawEdge', ...edge });
      if (!next.ok) throw new Error('setup failed');
      state = next.state;
    }
    // The next human edge closes the upper-left box and keeps the turn.
    const ready = { ...state, turn: 0 as const };
    const onAction = vi.fn().mockResolvedValue({ ok: true });
    const { rerender } = render(<DotsAndBoxesGame state={ready} mySeat={0} active onAction={onAction} />);
    const closing = screen.getByRole('button', { name: '竖边，第 1 行第 2 列，可画' });
    closing.focus();
    fireEvent.keyDown(closing, { key: 'Enter' });
    fireEvent.click(closing);
    const result = applyDotsAndBoxesAction(ready, 0, { type: 'drawEdge', orientation: 'V', row: 0, col: 1 });
    if (!result.ok) throw new Error('closing move failed');
    rerender(<DotsAndBoxesGame state={result.state} mySeat={0} active onAction={onAction} />);
    act(() => closing.blur());
    await waitFor(() => expect(document.activeElement).toMatchObject({ disabled: false }));
    expect(document.activeElement).toHaveClass('dots-edge');
    expect(onAction).toHaveBeenCalledTimes(1);
    rerender(<DotsAndBoxesGame state={result.state} mySeat={0} active={false} onAction={onAction} />);
    fireEvent.click(screen.getAllByRole('button', { name: /可画/ })[0]!);
    rerender(<DotsAndBoxesGame state={{ ...result.state, phase: 'finished' }} mySeat={0} active onAction={onAction} />);
    fireEvent.click(screen.getAllByRole('button', { name: /可画/ })[0]!);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
