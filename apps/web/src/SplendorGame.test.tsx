import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SPLENDOR_CARDS, createSplendorState, splendorDefinition, type SplendorState } from '@gamehall/game-core';
import { SplendorGame } from './SplendorGame';

function setup(state = createSplendorState({ playerCount: 2, startingPlayer: 0 }), active = true, onAction = vi.fn().mockResolvedValue({ ok: true })) {
  const view = splendorDefinition.viewFor(state, 0, 0);
  const rendered = render(<SplendorGame state={view} mySeat={0} active={active} members={[]} onAction={onAction} />);
  return { ...rendered, onAction };
}
describe('璀璨宝石操作', () => {
  it('按颜色并排展示永久与临时数量，黄金没有永久奖励且上限不计折扣', () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    state.players[0]!.bonuses.white = 3; state.players[0]!.tokens.white = 2; state.players[0]!.tokens.gold = 1;
    setup(state);
    const summary = screen.getByText('你的商会');
    expect(summary).toHaveTextContent('3/10 枚宝石 · 0 分');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(summary);
    expect(summary.closest('details')).toHaveAttribute('open');
    const white = within(screen.getByRole('region', { name: '钻石持有数量' }));
    expect(white.getByText('永久').parentElement).toHaveTextContent('永久3');
    expect(white.getByText('临时').parentElement).toHaveTextContent('临时2');
    const gold = within(screen.getByRole('region', { name: '黄金持有数量' }));
    expect(gold.getByText('永久').parentElement).toHaveTextContent('永久—');
    expect(gold.getByText('临时').parentElement).toHaveTextContent('临时1');
    expect(screen.getByRole('region', { name: '蓝宝石持有数量' })).toHaveTextContent('永久0临时0');
  });
  it('盲抽先打开确认面板，支持 Escape 关闭和焦点恢复', async () => {
    const { onAction } = setup();
    const deck = screen.getByRole('button', { name: /盲抽保留 3 阶顶牌/ }); deck.focus();
    fireEvent.click(deck);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus(); expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(deck).toHaveFocus();
    fireEvent.click(deck); fireEvent.click(screen.getByRole('button', { name: '确认盲抽保留' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'reserve', source: { kind: 'deck', tier: 3 } }));
  });

  it('交易面板的键盘焦点循环留在面板内', () => {
    setup(); fireEvent.click(screen.getByRole('button', { name: /盲抽保留 3 阶顶牌/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: '确认盲抽保留' })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(screen.getByRole('button', { name: '关闭卡牌详情' })).toHaveFocus();
  });
  it('选择宝石后确认提交，等待回执时防止重复', () => {
    const onAction = vi.fn(() => new Promise(() => {}));
    setup(undefined, true, onAction);
    fireEvent.click(screen.getByRole('button', { name: '钻石 4' }));
    fireEvent.click(screen.getByRole('button', { name: '蓝宝石 4' }));
    expect(screen.getByRole('button', { name: '确认拿取' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '祖母绿 4' }));
    fireEvent.click(screen.getByRole('button', { name: '确认拿取' }));
    fireEvent.click(screen.getByRole('button', { name: '正在确认…' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({ type: 'takeTokens', colors: ['white', 'blue', 'green'] });
  });

  it('卡牌详情默认普通宝石优先，允许手动用黄金替代', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    const paymentCard = SPLENDOR_CARDS.find((card) => card.id === 'L1-01')!;
    const tierOne = [paymentCard, ...SPLENDOR_CARDS.filter((card) => card.tier === 1 && card.id !== paymentCard.id)];
    state.market[1] = tierOne.slice(0, 4);
    state.decks[1] = tierOne.slice(4);
    expect(new Set([...state.market[1], ...state.decks[1]].map(card => card.id)).size).toBe(40);
    state.players[0]!.tokens.red = 2; state.players[0]!.tokens.black = 1; state.players[0]!.tokens.gold = 1;
    const { onAction } = setup(state);
    fireEvent.click(screen.getByRole('button', { name: /L1-01，/ }));
    expect(screen.getByLabelText(/支付红宝石/)).toHaveValue('2');
    fireEvent.change(screen.getByLabelText(/支付红宝石/), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '确认购买' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'purchase', source: { kind: 'market', tier: 1, cardId: 'L1-01' }, payment: { white: 0, blue: 0, green: 0, red: 1, black: 1, gold: 1 } }));
  });

  it('保留明牌需确认，并显示服务端错误', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    const onAction = vi.fn().mockResolvedValue({ ok: false, error: { message: '状态已更新' } });
    setup(state, true, onAction);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${state.market[3][0]!.id}，`) }));
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认保留，获得 1 黄金' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('状态已更新'));
  });

  it('归还数量必须准确，强制阶段禁止主行动', async () => {
    const state: SplendorState = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    state.phase = 'return-tokens'; state.players[0]!.tokens = { white: 3, blue: 3, green: 3, red: 2, black: 0, gold: 0 };
    const { onAction } = setup(state);
    expect(screen.getByRole('button', { name: '确认拿取' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '确认归还' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/归还钻石/), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '确认归还' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'returnTokens', tokens: { white: 1, blue: 0, green: 0, red: 0, black: 0, gold: 0 } }));
  });

  it('只能选择符合条件的一位贵族', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 }); state.phase = 'choose-noble';
    state.players[0]!.bonuses = { white: 4, blue: 4, green: 4, red: 4, black: 4 };
    const { onAction } = setup(state);
    fireEvent.click(screen.getAllByRole('button', { name: /选择贵族/ })[0]!);
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'chooseNoble', nobleId: state.nobles[0]!.id }));
  });

  it('暂停时所有提交关闭；对手保留牌只显示数量', () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    const secret = state.decks[3].pop()!; state.players[1]!.reserved.push(secret);
    setup(state, false);
    expect(screen.getByRole('heading', { name: '对局已暂停' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认拿取' })).toBeDisabled();
    const opponent = screen.getByText('玩家 2').closest('details')!;
    expect(opponent).not.toHaveAttribute('open');
    fireEvent.click(opponent.querySelector('summary')!);
    expect(opponent).toHaveAttribute('open');
    expect(opponent).toHaveTextContent('保留 1/3');
    expect(screen.queryByRole('button', { name: new RegExp(secret.id) })).not.toBeInTheDocument();
  });
});
