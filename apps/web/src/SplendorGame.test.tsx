import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SPLENDOR_CARDS, applySplendorAction, createSplendorState, splendorDefinition, type SplendorState } from '@gamehall/game-core';
import { SplendorGame } from './SplendorGame';
import { mockGameDialogs } from './test-game-dialog';

mockGameDialogs();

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
    const summary = screen.getByRole('button', { name: '你，0 分，查看商会' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(summary);
    const profile = screen.getByRole('dialog', { name: '你的商会' });
    expect(profile).toHaveTextContent('3/10');
    expect(profile).toHaveTextContent('0 分');
    expect(profile).toHaveTextContent('持有折扣');
    const white = within(screen.getByRole('region', { name: '钻石持有数量' }));
    expect(white.getByText('2')).toBeInTheDocument();
    expect(white.getByText('3')).toBeInTheDocument();
    const gold = screen.getByRole('region', { name: '黄金持有数量' });
    expect(gold).toHaveTextContent('1—');
    expect(screen.getByRole('region', { name: '蓝宝石持有数量' })).toHaveTextContent('00');
    expect(screen.getByLabelText('持有钻石 2')).toBeInTheDocument();
    expect(screen.getByLabelText('钻石折扣 +3')).toBeInTheDocument();
  });
  it('盲抽先打开确认面板，支持 Escape 关闭和焦点恢复', async () => {
    const { onAction } = setup();
    const deck = screen.getByRole('button', { name: /盲抽保留 3 阶顶牌/ }); deck.focus();
    fireEvent.click(deck);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: '关闭' })).toHaveFocus(); expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(within(dialog).getByRole('button', { name: '确认盲抽保留' })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(within(dialog).getByRole('button', { name: '关闭' })).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(deck).toHaveFocus();
    fireEvent.click(deck); fireEvent.click(screen.getByRole('button', { name: '确认盲抽保留' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'reserve', source: { kind: 'deck', tier: 3 } }));
  });

  it('交易面板使用原生模态框，关闭后焦点回到原来那张牌', () => {
    setup();
    const card = screen.getAllByRole('button', { name: /奖励，/ })[0]!;
    card.focus();
    fireEvent.click(card);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInstanceOf(HTMLDialogElement);
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(card).toHaveFocus();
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
    expect(screen.getByLabelText('支付红宝石')).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: '多用一枚红宝石' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '少用一枚红宝石' }));
    expect(screen.getByLabelText('支付红宝石')).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', { name: '少用一枚红宝石' }));
    expect(screen.getByRole('button', { name: '确认购买' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '多用一枚红宝石' }));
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
    expect(screen.queryByRole('button', { name: '确认拿取' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /盲抽保留 1 阶顶牌/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '确认归还' })).toBeDisabled();
    const white = screen.getByRole('button', { name: /归还钻石/ });
    expect(white).toHaveFocus();
    fireEvent.click(white);
    expect(screen.getByRole('button', { name: /归还祖母绿/ })).toBeDisabled();
    fireEvent.click(white);
    expect(screen.getByRole('button', { name: '确认归还' })).toBeDisabled();
    fireEvent.click(white);
    fireEvent.click(screen.getByRole('button', { name: '确认归还' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'returnTokens', tokens: { white: 1, blue: 0, green: 0, red: 0, black: 0, gold: 0 } }));
  });

  it('只能选择符合条件的一位贵族', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 }); state.phase = 'choose-noble';
    state.players[0]!.bonuses = { white: 4, blue: 4, green: 4, red: 4, black: 4 };
    const { onAction } = setup(state);
    fireEvent.click(screen.getByRole('button', { name: '选择贵族' }));
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: /选择贵族 / })[0]!);
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ type: 'chooseNoble', nobleId: state.nobles[0]!.id }));
  });

  it('暂停时所有提交关闭；对手保留牌只显示数量', () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    const secret = state.decks[3].pop()!; state.players[1]!.reserved.push(secret);
    setup(state, false);
    expect(screen.getByRole('heading', { name: '对局已暂停' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认拿取' })).toBeDisabled();
    const opponent = screen.getByRole('button', { name: '玩家 2，0 分，查看商会' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(opponent);
    expect(screen.getByRole('dialog', { name: '玩家 2的商会' })).toHaveTextContent('保留牌 1 / 3');
    expect(screen.getByText('仅该玩家可见')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(secret.id) })).not.toBeInTheDocument();
  });

  it('四人桌补牌只替换空位，其他卡和焦点留在原列', () => {
    const state = createSplendorState({ playerCount: 4, startingPlayer: 0 });
    const { rerender, onAction } = setup(state);
    expect(within(screen.getByRole('group', { name: '公共贵族' })).getAllByRole('button')).toHaveLength(5);
    expect(screen.getAllByRole('button', { name: /查看商会/ })).toHaveLength(4);
    const row = () => within(screen.getByRole('group', { name: '1 阶市场' })).getAllByRole('button', { name: /奖励，/ });
    row()[2]!.focus();
    const ids = state.market[1].map(card => card.id);
    const change = applySplendorAction(state, 0, { type: 'reserve', source: { kind: 'market', tier: 1, cardId: ids[1]! } });
    if (!change.ok) throw new Error(change.error.message);
    const added = change.state.market[1].find(card => !ids.includes(card.id))!;
    const view = splendorDefinition.viewFor(change.state, 0, 0);
    rerender(<SplendorGame state={view} mySeat={0} active members={[]} onAction={onAction} />);
    expect(row().map(button => button.dataset.card)).toEqual([ids[0], added.id, ids[2], ids[3]]);
    expect(row()[2]).toHaveFocus();
    fireEvent.click(row()[1]!);
    expect(screen.getByRole('dialog')).toHaveTextContent(added.id);
  });

  it('盲抽成功后原牌堆会禁用，焦点回到自己的商会，其他玩家行动时也不会丢失', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    let resolveAction!: (result: { ok: true }) => void;
    const ack = new Promise<{ ok: true }>(resolve => { resolveAction = resolve; });
    const { rerender, onAction } = setup(state, true, vi.fn(() => ack));
    const me = screen.getByRole('button', { name: '你，0 分，查看商会' });
    const deck = screen.getByRole('button', { name: /盲抽保留 3 阶顶牌/ });
    deck.focus();
    fireEvent.click(deck);
    const submit = screen.getByRole('button', { name: '确认盲抽保留' });
    submit.focus();
    fireEvent.click(submit);
    const show = (current: SplendorState) => rerender(<SplendorGame state={splendorDefinition.viewFor(current, 0, 0)}
      mySeat={0} active members={[]} onAction={onAction} />);
    const next = applySplendorAction(state, 0, { type: 'reserve', source: { kind: 'deck', tier: 3 } });
    if (!next.ok) throw new Error(next.error.message);
    show(next.state);
    expect(deck).toBeDisabled();
    resolveAction({ ok: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(me).toHaveFocus();
    const reply = applySplendorAction(next.state, 1, { type: 'reserve', source: { kind: 'deck', tier: 2 } });
    if (!reply.ok) throw new Error(reply.error.message);
    show(reply.state);
    expect(me).toHaveFocus();
  });

  it('同色两枚可以取消，异色不足三种可选择一枚，切换方式清除旧选择', () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    state.supply = { white: 4, blue: 2, green: 0, red: 0, black: 0, gold: 2 };
    const { onAction } = setup(state, true, vi.fn(() => new Promise(() => {})));
    const take = screen.getByRole('button', { name: '确认拿取' });
    const white = screen.getByRole('button', { name: '钻石 4' });
    fireEvent.click(screen.getByRole('button', { name: '同色两枚' }));
    expect(screen.getByRole('button', { name: '蓝宝石 2' })).toBeDisabled();
    fireEvent.click(white);
    expect(white).toHaveAccessibleName('钻石 4，已选 2 枚');
    expect(take).toBeEnabled();
    fireEvent.click(white);
    expect(take).toBeDisabled();
    fireEvent.click(white);
    fireEvent.click(screen.getByRole('button', { name: '不同颜色' }));
    expect(take).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '蓝宝石 2' }));
    fireEvent.click(take);
    expect(onAction).toHaveBeenCalledWith({ type: 'takeTokens', colors: ['blue'] });
  });

  it('保留牌从自己的商会购买，已满时不能盲抽或继续保留', async () => {
    const state = createSplendorState({ playerCount: 2, startingPlayer: 0 });
    const me = state.players[0]!;
    me.reserved = state.decks[1].splice(0, 3);
    me.bonuses = { white: 5, blue: 5, green: 5, red: 5, black: 5 };
    const { onAction } = setup(state);
    expect(screen.getByRole('button', { name: /盲抽保留 2 阶顶牌/ })).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: /奖励，/ })[0]!);
    expect(screen.getByRole('button', { name: /确认保留/ })).toBeDisabled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '保留牌 3/3' }));
    const cardId = me.reserved[0]!.id;
    fireEvent.click(screen.getByRole('button', { name: new RegExp(cardId) }));
    expect(screen.queryByRole('button', { name: /确认保留/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认购买' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({
      type: 'purchase', source: { kind: 'reserved', cardId },
      payment: { white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 0 },
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
