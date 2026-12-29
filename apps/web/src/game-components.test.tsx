import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTexasHoldemAction,
  applyGomokuAction,
  createGomokuState,
  createQuoridorState,
  createTwentyFourState,
  createTexasHoldemState,
  quoridorDefinition,
  texasHoldemDefinition,
  viewTwentyFourState,
} from '@gamehall/game-core';
import { GomokuGame, QuoridorGame, TexasHoldemGame, TwentyFourGame } from './game-components';

describe('game components', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('五子棋支持方向键移动与 Enter 落子', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    render(<GomokuGame state={createGomokuState(0)} mySeat={0} active onAction={onAction} />);
    const center = screen.getByRole('gridcell', { name: '第 8 行第 8 列，空位' });
    center.focus();
    fireEvent.keyDown(center, { key: 'ArrowRight' });
    const target = screen.getByRole('gridcell', { name: '第 8 行第 9 列，空位' });
    expect(target).toHaveFocus();
    fireEvent.keyDown(target, { key: 'Enter' });
    expect(onAction).toHaveBeenCalledWith({ type: 'place', row: 7, col: 8 });
  });

  it('五子棋使用 225 个格点并在标准坐标绘制五个纯视觉星位', () => {
    const { container } = render(<GomokuGame state={createGomokuState(0)} mySeat={0} active onAction={vi.fn()} />);
    const cells = screen.getAllByRole('gridcell');
    expect(cells).toHaveLength(225);
    expect(cells[0]).toHaveAttribute('data-row', '0');
    expect(cells[0]).toHaveAttribute('data-col', '0');
    expect(cells[224]).toHaveAttribute('data-row', '14');
    expect(cells[224]).toHaveAttribute('data-col', '14');
    const gridLayer = container.querySelector('.gomoku-grid-lines');
    const gridLines = gridLayer?.querySelector('svg');
    expect(gridLayer).toHaveAttribute('aria-hidden', 'true');
    expect(gridLines).toHaveAttribute('viewBox', '-0.5 -0.5 15 15');
    expect(gridLines?.querySelector('path')?.getAttribute('d')).toContain('M 14 0 V 14');
    expect(gridLines?.querySelector('rect')).toHaveAttribute('width', '14');
    expect(container.querySelectorAll('.board-star')).toHaveLength(5);
    for (const [row, col] of [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]]) {
      expect(container.querySelector(`.gomoku-cell[data-row="${row}"][data-col="${col}"] .board-star`)).not.toBeNull();
    }
    expect(screen.getByText(/方向键移动焦点/)).toHaveClass('sr-only');
  });

  it('五子棋直接展示全盘，快照更新时保留棋盘节点及键盘入口', () => {
    const onAction = vi.fn();
    const initial = createGomokuState(0);
    const { rerender } = render(<GomokuGame state={initial} mySeat={0} active onAction={onAction} />);
    const board = screen.getByRole('grid', { name: '15乘15五子棋棋盘' });
    expect(screen.queryByRole('group', { name: '棋盘视图' })).not.toBeInTheDocument();
    expect(board.querySelectorAll('[role="gridcell"]')).toHaveLength(225);
    expect(board.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    const move = applyGomokuAction(initial, 0, { type: 'place', row: 8, col: 9 });
    if (!move.ok) throw new Error('bad fixture');
    rerender(<GomokuGame state={move.state} mySeat={0} active onAction={onAction} />);
    expect(screen.getByRole('grid', { name: '15乘15五子棋棋盘' })).toBe(board);
    expect(screen.getByRole('gridcell', { name: /第 9 行第 10 列.*最近一步/ })).toBeInTheDocument();
    expect(board.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('五子棋拖动和触摸取消不会误落子，之后点按及键盘仍可落', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    render(<GomokuGame state={createGomokuState(0)} mySeat={0} active onAction={onAction} />);
    const center = screen.getByRole('gridcell', { name: '第 8 行第 8 列，空位' });
    fireEvent.pointerDown(center, { pointerId: 1, clientX: 90, clientY: 90, pointerType: 'mouse' });
    fireEvent.pointerMove(center, { pointerId: 1, clientX: 115, clientY: 92, pointerType: 'mouse' });
    fireEvent.pointerUp(center, { pointerId: 1, clientX: 115, clientY: 92, pointerType: 'mouse' });
    fireEvent.click(center, { detail: 1 });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.pointerDown(center, { pointerId: 5, clientX: 90, clientY: 90, pointerType: 'touch' });
    vi.stubGlobal('scrollY', 24);
    try {
      fireEvent.pointerUp(center, { pointerId: 5, clientX: 90, clientY: 90, pointerType: 'touch' });
      fireEvent.click(center, { detail: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.pointerDown(center, { pointerId: 2, clientX: 90, clientY: 90, pointerType: 'touch' });
    fireEvent.pointerCancel(center, { pointerId: 2, clientX: 90, clientY: 90, pointerType: 'touch' });
    fireEvent.click(center, { detail: 1 });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.pointerDown(center, { pointerId: 3, clientX: 90, clientY: 90, pointerType: 'touch' });
    fireEvent.pointerUp(center, { pointerId: 3, clientX: 91, clientY: 91, pointerType: 'touch' });
    fireEvent.click(center, { detail: 1 });
    expect(onAction).toHaveBeenCalledTimes(1);
    center.focus();
    fireEvent.keyDown(center, { key: 'Enter' });
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it('五子棋手势未结束时回合切换会废弃旧点击，电脑回合和终局禁止落子', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const initial = createGomokuState(0);
    const { rerender } = render(<GomokuGame state={initial} mySeat={0} active onAction={onAction} />);
    const center = screen.getByRole('gridcell', { name: '第 8 行第 8 列，空位' });
    fireEvent.pointerDown(center, { pointerId: 4, clientX: 10, clientY: 10 });
    const move = applyGomokuAction(initial, 0, { type: 'place', row: 0, col: 0 });
    if (!move.ok) throw new Error('bad fixture');
    rerender(<GomokuGame state={move.state} mySeat={0} active onAction={onAction} />);
    rerender(<GomokuGame state={initial} mySeat={0} active onAction={onAction} />);
    fireEvent.pointerUp(center, { pointerId: 4, clientX: 10, clientY: 10 });
    fireEvent.click(center, { detail: 1 });
    expect(onAction).not.toHaveBeenCalled();
    rerender(<GomokuGame state={move.state} mySeat={0} active onAction={onAction} />);
    fireEvent.click(center, { detail: 1 });
    expect(onAction).not.toHaveBeenCalled();
    rerender(<GomokuGame state={{ ...initial, phase: 'finished', result: { type: 'draw' } }} mySeat={0} active onAction={onAction} />);
    fireEvent.click(center, { detail: 1 });
    expect(onAction).not.toHaveBeenCalled();
  });

  it('路墙棋只在合法目标上触发移动', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const state = createQuoridorState(0);
    const view = quoridorDefinition.viewFor(state, 0, 0);
    render(<QuoridorGame state={view} mySeat={0} active onAction={onAction} />);
    const legal = view.legalMoves[0]!;
    fireEvent.click(screen.getByRole('gridcell', { name: new RegExp(`第 ${legal.row + 1} 行第 ${legal.col + 1} 列.*可移动`) }));
    expect(onAction).toHaveBeenCalledWith({ type: 'move', row: legal.row, col: legal.col });
  });

  it('路墙棋两枚棋子独立于棋格，十个槽位显示余墙', () => {
    const view = quoridorDefinition.viewFor(createQuoridorState(0), 0, 0);
    const { container } = render(<QuoridorGame state={view} mySeat={0} active onAction={vi.fn()} />);
    expect(screen.getAllByRole('gridcell')).toHaveLength(81);
    expect(container.querySelectorAll('.q-pawn')).toHaveLength(2);
    expect(container.querySelectorAll('.q-rack > .q-filled')).toHaveLength(20);
  });

  it('路墙棋棋盘和放墙锚点使用方向键单焦点导航', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const view = quoridorDefinition.viewFor(createQuoridorState(0), 0, 0);
    render(<QuoridorGame state={view} mySeat={0} active onAction={onAction} />);
    const cells = screen.getAllByRole('gridcell');
    expect(cells.filter((cell) => cell.tabIndex === 0)).toHaveLength(1);
    const pawn = screen.getByRole('gridcell', { name: /第 9 行第 5 列，你的棋子/ });
    pawn.focus();
    fireEvent.keyDown(pawn, { key: 'ArrowUp' });
    expect(screen.getByRole('gridcell', { name: /第 8 行第 5 列/ })).toHaveFocus();

    expect(screen.getByRole('button', { name: '移动棋子', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '放置横墙' }));
    expect(screen.getByRole('button', { name: '放置横墙', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移动棋子', pressed: false })).toBeInTheDocument();
    const legalWalls = screen.getAllByRole('button', { name: /横墙.*可放置/ }).filter((button) => !button.hasAttribute('disabled'));
    expect(legalWalls.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    legalWalls.find((button) => button.tabIndex === 0)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAccessibleName(/横墙.*第 1 行第 2 列.*可放置/);
  });

  it('路墙棋先选墙位再提交，取消和离线都清除预览，换边后双方目标与颜色一致', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const state = quoridorDefinition.viewFor(createQuoridorState(1), 1, 0);
    const { container, rerender } = render(<QuoridorGame state={state} mySeat={1} active onAction={onAction} />);
    const anchor = () => screen.getByRole('button', { name: /竖墙，锚点第 1 行第 2 列，可放置/ });
    const confirm = () => screen.getByRole('button', { name: '落墙' });
    const choose = () => {
      fireEvent.click(screen.getByRole('button', { name: '放置竖墙' }));
      expect(confirm()).toBeDisabled();
      fireEvent.click(anchor());
      expect(anchor()).toHaveAttribute('aria-pressed', 'true');
      expect(container.querySelector('.q-ghost.q-locked')).toBeInTheDocument();
      expect(confirm()).toHaveFocus();
    };
    expect(screen.getByRole('group', { name: /你，.*上边，余墙 10/ })).toHaveClass('q-teal');
    choose();
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(confirm(), { key: 'Escape' });
    expect(anchor()).toHaveFocus();
    expect(confirm()).toBeDisabled();
    fireEvent.keyDown(anchor(), { key: 'Escape' });
    expect(screen.getByRole('button', { name: '移动棋子', pressed: true })).toHaveFocus();
    choose();
    rerender(<QuoridorGame state={state} mySeat={1} active={false} availability="paused-peer" onAction={onAction} />);
    expect(container.querySelector('.q-ghost')).toBeNull();
    expect(screen.getByRole('button', { name: '放置竖墙' })).toBeDisabled();
    expect(onAction).not.toHaveBeenCalled();
    rerender(<QuoridorGame state={state} mySeat={1} active onAction={onAction} />);
    choose();
    fireEvent.click(confirm());
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({ type: 'placeWall', row: 0, col: 1, orientation: 'V' });
    expect(screen.getByRole('gridcell', { name: /你的棋子/ })).toHaveFocus();
    rerender(<QuoridorGame state={state} mySeat={0} active onAction={onAction} />);
    expect(screen.getByRole('group', { name: /你，.*下边，余墙 10/ })).toHaveClass('q-red');
    expect(screen.getByRole('button', { name: '放置横墙' })).toBeDisabled();
  });

  it('24 点快捷键生成安全算式并提交', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 0, suit: 'S', rank: 1 },
      { id: 5, suit: 'S', rank: 6 },
      { id: 18, suit: 'H', rank: 6 },
      { id: 37, suit: 'D', rank: 12 },
    ], '(6-1)*(6-1)-1', nowMs);
    render(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: '键盘输入' }));
    const input = screen.getByLabelText('输入算式');
    fireEvent.change(input, { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    fireEvent.change(input, { target: { value: '6*(12-6-1)' } });
    fireEvent.click(screen.getByRole('button', { name: '提交答案' }));
    expect(onAction).toHaveBeenCalledWith({ type: 'submit', expression: '6*(12-6-1)' });
  });

  it('24 点按点选顺序合并重复牌与精确分数，撤销、除零和提交锁均有效', () => {
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 7, suit: 'S', rank: 8 }, { id: 2, suit: 'S', rank: 3 },
      { id: 20, suit: 'H', rank: 8 }, { id: 15, suit: 'H', rank: 3 },
    ], '8/(3-8/3)', nowMs);
    const onAction = vi.fn().mockResolvedValue(undefined);
    const view = viewTwentyFourState(state, nowMs);
    const { rerender } = render(<TwentyFourGame state={view} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('textbox', { name: '输入算式' })).not.toBeInTheDocument();
    choose('3♠，数值 3'); choose('减'); choose('3♥，数值 3');
    choose('8♠，数值 8'); choose('除以'); choose('合并结果 0');
    expect(screen.getByRole('alert')).toHaveTextContent('不能除以零');
    expect(screen.getByRole('button', { name: '8♠，数值 8' })).toHaveAttribute('aria-pressed', 'true');
    choose('撤销一步');
    expect(screen.getByRole('button', { name: '3♥，数值 3' })).toBeEnabled();
    choose('8♥，数值 8'); choose('除以'); choose('3♥，数值 3');
    expect(screen.queryByRole('button', { name: '8♥，数值 8' })).not.toBeInTheDocument();
    choose('3♠，数值 3'); choose('减'); choose('合并结果 8/3');
    choose('8♠，数值 8'); choose('除以'); choose('合并结果 1/3');
    expect(screen.getByRole('button', { name: '合并结果 24' })).toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
    rerender(<TwentyFourGame state={view} mySeat={0} active={false} serverNowMs={nowMs} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '提交答案' })).toBeDisabled();
    rerender(<TwentyFourGame state={view} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    choose('提交答案');
    expect(onAction).toHaveBeenCalledExactlyOnceWith({ type: 'submit', expression: '(8/(3-(8/3)))' });
    choose('撤销一步');
    expect(screen.getByRole('button', { name: '合并结果 1/3' })).toBeEnabled();
    choose('撤销一步');
    expect(screen.getByRole('button', { name: '合并结果 8/3' })).toBeEnabled();
    choose('撤销一步');
    expect(screen.getByRole('button', { name: '8♥，数值 8' })).toBeEnabled();
    choose('3♥，数值 3'); choose('减'); choose('8♥，数值 8');
    expect(screen.getByRole('button', { name: '合并结果 -5' })).toBeEnabled();
    choose('重置算式');
    expect(screen.getByRole('button', { name: '8♥，数值 8' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '提交答案' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '撤销一步' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重置算式' })).toBeDisabled();
  });

  it('24 点按光标与选区编辑，可点击牌面输入数值，计时刷新不抢焦点', () => {
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 0, suit: 'S', rank: 1 }, { id: 5, suit: 'S', rank: 6 },
      { id: 23, suit: 'H', rank: 11 }, { id: 37, suit: 'D', rank: 12 },
    ], '1+6+11+12', nowMs);
    const onAction = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: '键盘输入' }));
    const input = screen.getByLabelText('输入算式') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '12+3' } });
    input.focus();
    input.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    expect(input).toHaveValue('*12+3');
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    input.setSelectionRange(1, 3);
    fireEvent.click(screen.getByRole('button', { name: /J♥，输入数值 11/ }));
    expect(input).toHaveValue('*11+3');
    expect(input.selectionStart).toBe(3);
    input.setSelectionRange(1, 3);
    fireEvent.click(screen.getByRole('button', { name: '退格' }));
    expect(input).toHaveValue('*+3');
    expect(input.selectionStart).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '退格' }));
    expect(input).toHaveValue('+3');
    expect(input.selectionStart).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    fireEvent.click(screen.getByRole('button', { name: /A♠，输入数值 1/ }));
    expect(input).toHaveValue('1');
    expect(input).toHaveFocus();

    screen.getByRole('button', { name: '提交答案' }).focus();
    rerender(<TwentyFourGame state={viewTwentyFourState(state, nowMs + 1000)} mySeat={0} active serverNowMs={nowMs + 1000} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '提交答案' })).toHaveFocus();
  });

  it('24 点限制长度、组合输入及暂停和超时提交', () => {
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 0, suit: 'S', rank: 1 }, { id: 5, suit: 'S', rank: 6 },
      { id: 23, suit: 'H', rank: 11 }, { id: 37, suit: 'D', rank: 12 },
    ], '1+6+11+12', nowMs);
    const onAction = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: '键盘输入' }));
    const input = screen.getByLabelText('输入算式') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1'.repeat(127) } });
    input.setSelectionRange(127, 127);
    fireEvent.click(screen.getByRole('button', { name: /J♥，输入数值 11/ }));
    expect(input.value).toHaveLength(127);
    fireEvent.change(input, { target: { value: '2'.repeat(129) } });
    expect(input.value).toHaveLength(128);
    fireEvent.change(input, { target: { value: '1+6+11+12' } });
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAction).toHaveBeenCalledOnce();

    rerender(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active={false} serverNowMs={nowMs} onAction={onAction} />);
    expect(input).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('1+6+11+12');
    expect(onAction).toHaveBeenCalledOnce();
    rerender(<TwentyFourGame state={viewTwentyFourState(state, nowMs + 30_000)} mySeat={0} active serverNowMs={nowMs + 30_000} onAction={onAction} />);
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: '提交答案' })).toBeDisabled();
  });

  it('24 点原生输入、粘贴与快捷编辑共享撤销重做顺序，键盘只作用于算式', () => {
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 0, suit: 'S', rank: 1 }, { id: 5, suit: 'S', rank: 6 },
      { id: 23, suit: 'H', rank: 11 }, { id: 37, suit: 'D', rank: 12 },
    ], '1+6+11+12', nowMs);
    const onAction = vi.fn().mockResolvedValue(undefined);
    render(<><TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} /><input aria-label="聊天输入测试" /></>);
    fireEvent.click(screen.getByRole('button', { name: '键盘输入' }));
    const input = screen.getByLabelText('输入算式') as HTMLInputElement;
    input.focus();
    for (const value of ['1', '12', '12+', '12+3']) fireEvent.input(input, { target: { value }, inputType: 'insertText' });
    expect(input).toHaveValue('12+3');
    input.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole('button', { name: '+' }));
    expect(input).toHaveValue('+12+3');
    expect(input.selectionStart).toBe(1);
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(input).toHaveValue('12+3');
    expect(input.selectionStart).toBe(0);
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(input).toHaveValue('');
    fireEvent.keyDown(input, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(input).toHaveValue('12+3');
    fireEvent.keyDown(input, { key: 'y', ctrlKey: true });
    expect(input).toHaveValue('+12+3');

    input.setSelectionRange(1, 3);
    fireEvent.select(input);
    fireEvent.input(input, { target: { value: '+7+3' }, inputType: 'insertFromPaste' });
    expect(input).toHaveValue('+7+3');
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(input).toHaveValue('+12+3');
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(input).toHaveValue('+7+3');
    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect(input).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(input).toHaveValue('+7+3');

    const chat = screen.getByLabelText('聊天输入测试');
    chat.focus();
    expect(fireEvent.keyDown(chat, { key: 'z', ctrlKey: true })).toBe(true);
    expect(input).toHaveValue('+7+3');
  });

  it('24 点组合输入可整体撤销，暂停时历史不可改，历史长度有界', () => {
    const nowMs = 1_000_000;
    const state = createTwentyFourState([
      { id: 0, suit: 'S', rank: 1 }, { id: 5, suit: 'S', rank: 6 },
      { id: 23, suit: 'H', rank: 11 }, { id: 37, suit: 'D', rank: 12 },
    ], '1+6+11+12', nowMs);
    const onAction = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: '键盘输入' }));
    const input = screen.getByLabelText('输入算式') as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: '1' }, inputType: 'insertCompositionText' });
    fireEvent.compositionEnd(input);
    expect(input).toHaveValue('1');
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(input).toHaveValue('');
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(input).toHaveValue('1');
    rerender(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active={false} serverNowMs={nowMs} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(input).toHaveValue('1');
    rerender(<TwentyFourGame state={viewTwentyFourState(state, nowMs)} mySeat={0} active serverNowMs={nowMs} onAction={onAction} />);

    for (let index = 2; index <= 70; index++) fireEvent.input(input, { target: { value: String(index) }, inputType: 'insertFromPaste' });
    for (let index = 0; index < 64; index++) fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(input).toHaveValue('6');
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled();
  });

  it('德州扑克只展示自己的手牌并提交跟注/弃牌操作', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const view = texasHoldemDefinition.viewFor(state, 0, 0);
    render(<TexasHoldemGame state={view} mySeat={0} active onAction={onAction} />);
    expect(screen.getByLabelText('你的手牌').querySelectorAll('.poker-card:not(.is-hidden)')).toHaveLength(2);
    expect(screen.getByLabelText('对手手牌').querySelectorAll('.poker-card.is-hidden')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /跟注/ }));
    expect(onAction).toHaveBeenCalledWith({ type: 'call' });
    expect(screen.getByRole('button', { name: '弃牌' })).toBeInTheDocument();
  });

  it('德州扑克用已确认的范围编辑本轮目标额，面额筹码与快捷额度区分待投和总额', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const view = texasHoldemDefinition.viewFor(state, 0, 0);
    const rendered = render(<TexasHoldemGame state={view} snapshotVersion={1} mySeat={0} active onAction={onAction} />);
    const editor = screen.getByRole('group', { name: '加注目标' });
    const input = within(editor).getByLabelText('加注至');
    expect(input).toHaveValue('40');
    expect(input).toHaveAttribute('title', '可选 40 至 1000');
    expect(editor.querySelector('[data-pending-wager]')).toHaveAttribute('data-pending-wager', '30');
    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: '加注' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '39' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(input, { target: { value: '1001' } });
    expect(screen.getByRole('button', { name: '加注' })).toBeDisabled();
    fireEvent.click(within(editor).getByText('满池', { selector: 'button' }));
    expect(input).toHaveValue('60');
    fireEvent.click(within(editor).getByRole('button', { name: '添加 25 筹码' }));
    fireEvent.keyDown(within(editor).getByRole('button', { name: '添加 5 筹码' }), { key: 'ArrowDown' });
    fireEvent.wheel(input, { deltaY: -100 });
    expect(input).toHaveValue('80');
    expect(editor.querySelector('[data-pending-wager]')).toHaveAttribute('data-pending-wager', '70');
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '加注至 80' }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith({ type: 'raise', amount: 80 });

    rendered.rerender(<TexasHoldemGame state={view} snapshotVersion={4} mySeat={0} active={false} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '加注' })).toBeDisabled();
    expect(input).toBeDisabled();
    rendered.rerender(<TexasHoldemGame state={view} snapshotVersion={5} mySeat={0} active onAction={onAction} />);
    expect(input).toHaveValue('40');
  });

  it('德州扑克单手结算保持牌面可见并由存活玩家确认下一手', () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    let state = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const folded = applyTexasHoldemAction(state, 0, { type: 'fold' });
    if (!folded.ok) throw new Error(folded.error.message);
    state = folded.state;
    const table = (active: boolean) => <TexasHoldemGame state={texasHoldemDefinition.viewFor(state, 0, 0)} mySeat={0} active={active} members={[
      { seat: 0, nickname: '北风', ready: true, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
      { seat: 1, nickname: '南山', ready: true, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
    ]} onAction={onAction} />;
    const { container, rerender } = render(table(true));
    const actions = screen.getByRole('group', { name: '结算操作' });
    const details = screen.getByLabelText('第 1 手结算');
    expect(details).toHaveTextContent('南山 收下底池');
    expect(details).toHaveAttribute('popover', 'auto');
    expect(within(actions).getByRole('button', { name: '结算明细' })).toHaveAttribute('popovertarget', details.id);
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('group', { name: '下注操作' })).toBeNull();
    expect(screen.getByText(/未摊牌的手牌继续保密/)).toBeInTheDocument();
    expect(container.querySelectorAll('.poker-community .poker-card')).toHaveLength(5);
    expect(container.querySelectorAll('.poker-table-layout [data-chip-value]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '添加 25 筹码' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '加注至' })).toBeNull();
    expect(screen.getByText('已派彩')).toBeInTheDocument();
    expect(screen.getByLabelText('对手手牌').querySelectorAll('.poker-card.is-hidden')).toHaveLength(2);
    const ready = within(actions).getByRole('button', { name: '准备下一手' });
    expect(details).not.toContainElement(ready);
    expect(ready).toHaveTextContent('准备下一手0 / 2');
    expect(ready).toHaveAccessibleDescription('下一手确认 0/2');
    rerender(table(false));
    expect(ready).toBeDisabled();
    fireEvent.click(ready);
    expect(onAction).not.toHaveBeenCalled();
    rerender(table(true));
    fireEvent.click(ready);
    const confirmed = applyTexasHoldemAction(state, 0, { type: 'readyNextHand' });
    if (!confirmed.ok) throw new Error(confirmed.error.message);
    state = confirmed.state;
    rerender(table(true));
    expect(within(actions).getByRole('button', { name: '已准备' })).toBe(ready);
    expect(ready).toBeDisabled();
    expect(ready).toHaveTextContent('已准备1 / 2');
    expect(ready).toHaveAccessibleDescription('下一手确认 1/2');
    fireEvent.click(ready);
    expect(onAction).toHaveBeenCalledExactlyOnceWith({ type: 'readyNextHand' });
  });

  it('德州扑克的新公共牌按发牌节奏逐张显现并暂时锁定操作', () => {
    vi.useFakeTimers();
    const onAction = vi.fn().mockResolvedValue(undefined);
    const initialState = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const firstAction = applyTexasHoldemAction(initialState, initialState.turn!, { type: 'call' });
    if (!firstAction.ok) throw new Error(firstAction.error.message);
    const flopAction = applyTexasHoldemAction(firstAction.state, firstAction.state.turn!, { type: 'check' });
    if (!flopAction.ok) throw new Error(flopAction.error.message);
    const initialView = texasHoldemDefinition.viewFor(initialState, 0, 0);
    const flopView = texasHoldemDefinition.viewFor(flopAction.state, 0, 0);
    const { container, rerender } = render(<TexasHoldemGame state={initialView} snapshotVersion={1} mySeat={0} active onAction={onAction} />);

    expect(container.querySelector('.poker-deck')).toBeInTheDocument();
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(0);
    rerender(<TexasHoldemGame state={flopView} snapshotVersion={2} mySeat={0} active onAction={onAction} />);
    expect(screen.getByText('翻牌发牌中')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '跟注 0' })).not.toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(140); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(1);
    expect(container.querySelector('.poker-community .poker-card.is-dealing')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(260); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(2);
    expect(container.querySelectorAll('.poker-community .poker-card.is-dealing')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(260); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(3);
    expect(container.querySelectorAll('.poker-community .poker-card.is-dealing')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(260); });
    expect(container.querySelector('.poker-community .poker-card.is-dealing')).toBeNull();
    expect(screen.getByText('等待好友行动')).toBeInTheDocument();
  });

  it('德州扑克底池包含弃牌玩家投入，换街后筹码按面额与枚数收进中央', () => {
    let state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: () => 0.2 });
    function actOnTable(action: Parameters<typeof applyTexasHoldemAction>[2]) {
      const applied = applyTexasHoldemAction(state, state.turn!, action);
      if (!applied.ok) throw new Error(applied.error.message);
      state = applied.state;
    }
    actOnTable({ type: 'call' });
    actOnTable({ type: 'raise', amount: 40 });
    actOnTable({ type: 'fold' });
    const onAction = vi.fn();
    const view = () => texasHoldemDefinition.viewFor(state, 0, 0);
    const { container, rerender } = render(<TexasHoldemGame state={view()} snapshotVersion={1} mySeat={0} active onAction={onAction} />);
    expect(screen.getByLabelText('当前底池 90')).toHaveTextContent('已收 0');
    const folded = container.querySelector<HTMLElement>('[data-seat="1"]')!;
    expect(folded).toHaveTextContent('已弃牌');
    expect(within(folded).getByLabelText('本轮投入 10')).toBeInTheDocument();
    expect(folded.querySelector('[data-chip-value="5"]')).toHaveAttribute('data-chip-count', '2');

    actOnTable({ type: 'call' });
    rerender(<TexasHoldemGame state={view()} snapshotVersion={2} mySeat={0} active onAction={onAction} />);
    expect(container.querySelectorAll('.poker-chip-motion > span')).toHaveLength(1);
    actOnTable({ type: 'call' });
    rerender(<TexasHoldemGame state={view()} snapshotVersion={3} mySeat={0} active onAction={onAction} />);
    const pot = screen.getByLabelText('已收底池筹码 130');
    expect(pot).toHaveAttribute('data-pot-amount', '130');
    expect([...pot.querySelectorAll('[data-chip-value]')].map((chip) => [chip.getAttribute('data-chip-value'), chip.getAttribute('data-chip-count')]))
      .toEqual([['100', '1'], ['25', '1'], ['5', '1']]);
    expect(container.querySelector('.poker-seat [data-chip-value]')).toBeNull();
    expect(container.querySelectorAll('.poker-chip-motion > span')).toHaveLength(4);
    rerender(<TexasHoldemGame state={view()} snapshotVersion={7} mySeat={0} active={false} availability="reconnecting" onAction={onAction} />);
    expect(container.querySelector('.poker-chip-motion')).toBeNull();
    expect(screen.getByLabelText('当前底池 130')).toContainElement(pot);
  });

  it.each([
    { seats: [0, 3] as const, positions: [['north', 0], ['south', 3]] },
    { seats: [0, 2, 3] as const, positions: [['west', 0], ['east', 2], ['south', 3]] },
  ])('德州扑克按相对座位排列稀疏房间 $seats', ({ seats, positions }) => {
    const state = createTexasHoldemState({ seats: [...seats], dealerSeat: 0, rng: () => 0.2 });
    const { container } = render(<TexasHoldemGame state={texasHoldemDefinition.viewFor(state, 3, 0)} mySeat={3} active onAction={vi.fn()} />);
    expect(container.querySelectorAll('[data-seat]')).toHaveLength(seats.length);
    for (const [position, seat] of positions) {
      expect(container.querySelector(`.seat-${position}`)).toHaveAttribute('data-seat', String(seat));
    }
  });

  it('双方 all-in 时公共牌一张一张跑完后才揭晓结算', () => {
    vi.useFakeTimers();
    const onAction = vi.fn().mockResolvedValue(undefined);
    const initialState = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const firstAllIn = applyTexasHoldemAction(initialState, initialState.turn!, { type: 'allIn' });
    if (!firstAllIn.ok) throw new Error(firstAllIn.error.message);
    const finalAction = applyTexasHoldemAction(firstAllIn.state, firstAllIn.state.turn!, { type: 'allIn' });
    if (!finalAction.ok) throw new Error(finalAction.error.message);
    const initialView = texasHoldemDefinition.viewFor(initialState, 0, 0);
    const finalView = texasHoldemDefinition.viewFor(finalAction.state, 0, 0);
    const { container, rerender } = render(<TexasHoldemGame state={initialView} snapshotVersion={1} mySeat={0} active onAction={onAction} />);

    rerender(<TexasHoldemGame state={finalView} snapshotVersion={2} mySeat={0} active onAction={onAction} />);
    expect(screen.getByText(/ALL-IN · 翻牌发牌中/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/第 1 手结算/)).not.toBeInTheDocument();
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(0);
    expect(screen.getByLabelText('对手手牌').querySelectorAll('.poker-card.is-hidden')).toHaveLength(2);
    expect(screen.queryByText('已淘汰')).not.toBeInTheDocument();
    expect(screen.queryByText('筹码 2000')).not.toBeInTheDocument();
    expect(screen.getAllByText('全下', { selector: '.poker-seat-meta strong' })).toHaveLength(2);
    const allInPot = screen.getByLabelText('已收底池筹码 2000');
    expect(allInPot.querySelector('[data-chip-value="100"]')).toHaveAttribute('data-chip-count', '20');

    act(() => { vi.advanceTimersByTime(1_100); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(4);
    expect(screen.queryByLabelText(/第 1 手结算/)).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1_200); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(5);
    expect(screen.getByLabelText(/第 1 手结算/)).toBeInTheDocument();
    expect(screen.getByText(/摊牌获胜|收下底池/)).toBeInTheDocument();
    expect(container.querySelector('.poker-pot-stack')).toBeNull();
    expect(screen.getByLabelText('底池筹码已结算')).toBeInTheDocument();
  });

  it('德州扑克不再提供牌桌音效控制', () => {
    render(<TexasHoldemGame state={texasHoldemDefinition.viewFor(createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 }), 0, 0)} mySeat={0} active onAction={vi.fn()} />);
    expect(screen.queryByText(/牌桌音效/)).not.toBeInTheDocument();
  });

  it('减少动态效果时直接显示权威公共牌并保留当前动作限制', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
    try {
      const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
      const called = applyTexasHoldemAction(initial, initial.turn!, { type: 'call' });
      if (!called.ok) throw new Error(called.error.message);
      const flop = applyTexasHoldemAction(called.state, called.state.turn!, { type: 'check' });
      if (!flop.ok) throw new Error(flop.error.message);
      const onAction = vi.fn();
      const onPresentationLockChange = vi.fn();
      const { container, rerender } = render(<TexasHoldemGame state={texasHoldemDefinition.viewFor(initial, 0, 0)} snapshotVersion={1} mySeat={0} active onAction={onAction} onPresentationLockChange={onPresentationLockChange} />);
      rerender(<TexasHoldemGame state={texasHoldemDefinition.viewFor(flop.state, 0, 0)} snapshotVersion={2} mySeat={0} active={false} onAction={onAction} onPresentationLockChange={onPresentationLockChange} />);
      expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(3);
      expect(container.querySelector('.poker-card.is-dealing')).not.toBeInTheDocument();
      expect(onPresentationLockChange).toHaveBeenCalledWith(false);
      expect(onPresentationLockChange).not.toHaveBeenCalledWith(true);
      expect(onAction).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('发牌期间收到更新的同街快照时结束旧动画并显示新快照', () => {
    vi.useFakeTimers();
    const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 });
    const called = applyTexasHoldemAction(initial, initial.turn!, { type: 'call' });
    if (!called.ok) throw new Error(called.error.message);
    const flop = applyTexasHoldemAction(called.state, called.state.turn!, { type: 'check' });
    if (!flop.ok) throw new Error(flop.error.message);
    const onAction = vi.fn();
    const onPresentationLockChange = vi.fn();
    const { container, rerender } = render(<TexasHoldemGame state={texasHoldemDefinition.viewFor(initial, 0, 0)} snapshotVersion={1} mySeat={0} active onAction={onAction} onPresentationLockChange={onPresentationLockChange} />);
    const flopView = texasHoldemDefinition.viewFor(flop.state, 0, 0);
    rerender(<TexasHoldemGame state={flopView} snapshotVersion={2} mySeat={0} active onAction={onAction} onPresentationLockChange={onPresentationLockChange} />);
    act(() => { vi.advanceTimersByTime(140); });
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(1);
    expect(onPresentationLockChange).toHaveBeenLastCalledWith(true);
    rerender(<TexasHoldemGame state={flopView} snapshotVersion={3} mySeat={0} active={false} onAction={onAction} onPresentationLockChange={onPresentationLockChange} />);
    expect(onPresentationLockChange).toHaveBeenLastCalledWith(false);
    expect(container.querySelectorAll('.poker-community .poker-card:not(.is-placeholder)')).toHaveLength(3);
    act(() => { vi.runOnlyPendingTimers(); });
    expect(container.querySelector('.poker-card.is-dealing')).not.toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });
});
