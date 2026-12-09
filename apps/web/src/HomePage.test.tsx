import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useImperativeHandle, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameHallClient } from './gamehall-client';
import { HomePage } from './HomePage';
import { NICKNAME_STORAGE_KEY } from './client-preferences';
import { SOKOBAN_ATTEMPT_KEY, writeSokobanAttempt } from './sokoban-progress';
import { sokobanLevels } from '@gamehall/game-core';
import type { PointCloudControl } from './LobbyPointCloud';
import { sceneDuration, type SceneTransition } from './lobby-transition';

const clock = vi.hoisted(() => ({ controlled: false, transition: null as SceneTransition | null }));
vi.mock('./LobbyPointCloud', () => ({
  default: function MockPointCloud({ ref }: { ref?: Ref<PointCloudControl> }) {
    useImperativeHandle(ref, () => ({
      select(_game, transition) {
        if (clock.controlled) clock.transition = transition;
        else transition.update(sceneDuration);
      },
      settle() { clock.transition?.update(sceneDuration); },
    }), []);
    return clock.controlled ? <span data-testid="point-cloud" /> : null;
  },
}));

function clientStub(overrides: Partial<GameHallClient> = {}): GameHallClient {
  return {
    loading: false,
    connection: 'online',
    session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
    room: null,
    game: null,
    error: null,
    clearError: vi.fn(),
    reconnect: vi.fn(),
    createRoom: vi.fn().mockResolvedValue({ ok: true }),
    joinRoom: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  } as GameHallClient;
}

const titles = ['五子棋', '德州扑克', '四子连线', '璀璨宝石', '黑白棋', '点格棋', '24 点', '路墙棋', '推箱子', '连灯解谜'];
const entries = ['gomoku', 'texas-holdem', 'connect-four', 'splendor', 'reversi', 'dots-and-boxes', 'twenty-four', 'quoridor'];
const stage = () => within(screen.getByRole('region', { name: '当前游戏' }));
const nav = () => within(screen.getByRole('navigation', { name: '选择游戏' }));
const select = (name: string) => fireEvent.click(nav().getByRole('button', { name }));
const entry = (name: string, label = '进入游戏') => stage().getByRole('button', { name: label + '：' + name });
const rules = (name: string) => stage().getByRole('button', { name: '查看' + name + '玩法规则' });
const nickname = () => screen.getByRole('textbox', { name: '玩家昵称' });
const dialog = () => screen.getByRole('dialog');
const joinNickname = () => within(dialog()).getByRole('textbox', { name: '玩家昵称' });
const code = () => within(dialog()).getByRole('textbox', { name: '房间邀请码' });
const joinButton = () => screen.getByRole('button', { name: '加入房间' });
const confirmJoin = () => within(dialog()).getByRole('button', { name: '确认加入' });
const closeDialog = () => fireEvent.keyDown(window, { key: 'Escape' });

describe('HomePage', () => {
  afterEach(() => {
    cleanup();
    clock.controlled = false;
    clock.transition = null;
    vi.useRealTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('按固定顺序切换十款游戏，选中游戏不会建房或启动单机', () => {
    const onPractice = vi.fn();
    const client = clientStub();
    render(<HomePage client={client} onPractice={onPractice} />);
    expect(nav().getAllByRole('button').map((button) => button.textContent)).toEqual(titles);
    for (const name of titles) {
      select(name);
      expect(nav().getByRole('button', { name, current: true })).toBeInTheDocument();
      expect(stage().getByRole('heading', { name })).toBeInTheDocument();
      expect(stage().getAllByRole('button')).toHaveLength(2);
      expect(rules(name)).toBeEnabled();
    }
    expect(client.createRoom).not.toHaveBeenCalled();
    expect(client.joinRoom).not.toHaveBeenCalled();
    expect(onPractice).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /收藏|随机|残局/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/已通关|本标签第|步数/)).not.toBeInTheDocument();
  });

  it('从首页按方向键在两行五列间选择，焦点和唯一的 Tab 入口随当前项移动', () => {
    const onSelectGame = vi.fn();
    const client = clientStub();
    render(<HomePage client={client} onSelectGame={onSelectGame} />);
    function move(key: string, name: string) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      const current = nav().getByRole('button', { name, current: true });
      expect(current).toHaveFocus();
      expect(nav().getAllByRole('button').filter(button => button.tabIndex === 0)).toEqual([current]);
      expect(stage().getByRole('heading', { name })).toBeInTheDocument();
    }
    move('ArrowRight', '德州扑克');
    move('ArrowDown', '24 点');
    move('ArrowLeft', '点格棋');
    move('ArrowLeft', '点格棋');
    move('ArrowDown', '点格棋');
    move('ArrowUp', '五子棋');
    move('ArrowUp', '五子棋');
    select('黑白棋');
    move('ArrowRight', '黑白棋');
    move('ArrowDown', '连灯解谜');
    move('ArrowRight', '连灯解谜');
    expect(onSelectGame.mock.calls.flat()).toEqual(['texas-holdem', 'twenty-four', 'dots-and-boxes', 'gomoku', 'reversi', 'lights-out']);
    expect(client.createRoom).not.toHaveBeenCalled();
  });

  it('首页 Enter 校验昵称，方向键选中后 Enter 进入对应等待房', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(nickname()).toHaveFocus();
    expect(nickname()).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(nickname(), { target: { value: '棋手' } });
    expect(fireEvent.keyDown(nickname(), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(rules('五子棋'), { key: 'Enter' })).toBe(true);
    fireEvent.click(rules('五子棋'));
    expect(fireEvent.keyDown(document.body, { key: 'Enter' })).toBe(true);
    closeDialog();
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Enter' }); });
    expect(client.createRoom).toHaveBeenCalledExactlyOnceWith('棋手', 'texas-holdem');
  });

  it('离线时 Enter 仍能进入本地游戏，忽略长按、组合键和输入法确认键', () => {
    const onPractice = vi.fn();
    const client = clientStub({ connection: 'offline' });
    render(<HomePage client={client} onPractice={onPractice} />);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(client.createRoom).not.toHaveBeenCalled();
    expect(nickname()).not.toHaveFocus();
    select('推箱子');
    const game = nav().getByRole('button', { name: '推箱子' });
    for (const options of [{ repeat: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(game, { key: 'Enter', ...options });
    }
    expect(onPractice).not.toHaveBeenCalled();
    fireEvent.keyDown(game, { key: 'Enter' });
    expect(onPractice).toHaveBeenCalledExactlyOnceWith('sokoban', 'card:sokoban');
  });

  it('输入昵称、中文组字和使用组合键时保留方向键原行为', () => {
    const onSelectGame = vi.fn();
    render(<HomePage client={clientStub()} onSelectGame={onSelectGame} />);
    nickname().focus();
    expect(fireEvent.keyDown(nickname(), { key: 'ArrowLeft' })).toBe(true);
    expect(nickname()).toHaveFocus();
    for (const options of [{ isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
      expect(fireEvent.keyDown(document.body, { key: 'ArrowRight', ...options })).toBe(true);
    }
    fireEvent.compositionStart(nickname());
    expect(fireEvent.keyDown(document.body, { key: 'ArrowRight' })).toBe(true);
    expect(onSelectGame).not.toHaveBeenCalled();
  });

  it('转场中返回上一款时沿用当前透明度，立即入房会先完成最新转场', async () => {
    clock.controlled = true;
    const opacityOnEntry: string[] = [];
    const createRoom = vi.fn<GameHallClient['createRoom']>(async () => {
      opacityOnEntry.push(stage().getByRole('heading', { name: '德州扑克' }).style.opacity);
      return { ok: true };
    });
    const { container } = render(<HomePage client={clientStub({ createRoom })} />);
    await screen.findByTestId('point-cloud');
    fireEvent.change(nickname(), { target: { value: '棋手' } });

    select('德州扑克');
    expect(stage().getByRole('heading', { name: '德州扑克' })).toHaveStyle({ opacity: '0' });
    clock.transition!.update(490);
    const firstOpacity = Number(stage().getByRole('heading', { name: '德州扑克' }).style.opacity);
    expect(firstOpacity).toBeGreaterThan(0);
    expect(firstOpacity).toBeLessThan(1);

    select('五子棋');
    const outgoing = container.querySelector<HTMLElement>('.game-copy-layer[aria-hidden="true"] h1')!;
    expect(outgoing).toHaveTextContent('德州扑克');
    expect(Number(outgoing.style.opacity)).toBeCloseTo(firstOpacity);
    clock.transition!.update(65);
    const returningOpacity = Number(outgoing.style.opacity);
    select('德州扑克');
    expect(Number(stage().getByRole('heading', { name: '德州扑克' }).style.opacity)).toBeCloseTo(returningOpacity);
    expect(stage().getAllByRole('heading')).toHaveLength(1);

    await act(async () => fireEvent.click(entry('德州扑克')));
    expect(createRoom).toHaveBeenCalledExactlyOnceWith('棋手', 'texas-holdem');
    expect(opacityOnEntry).toEqual(['1']);
  });

  it('离线时两个本地解谜仍能打开，八个等候房入口暂停', () => {
    const onPractice = vi.fn();
    const client = clientStub({ connection: 'offline' });
    render(<HomePage client={client} onPractice={onPractice} />);
    expect(nickname()).toBeEnabled();
    fireEvent.click(joinButton());
    expect(code()).toBeEnabled();
    expect(confirmJoin()).toBeDisabled();
    closeDialog();
    for (const name of titles.slice(0, 8)) {
      select(name);
      expect(entry(name)).toBeDisabled();
      fireEvent.click(entry(name));
    }
    select('推箱子');
    fireEvent.click(entry('推箱子', '开始游戏'));
    select('连灯解谜');
    fireEvent.click(entry('连灯解谜', '开始游戏'));
    expect(onPractice.mock.calls).toEqual(['sokoban', 'lights-out'].map((id) => [id, `card:${id}`]));
    expect(client.createRoom).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
    expect(client.reconnect).toHaveBeenCalledTimes(1);
  });

  it('只读已存在的解谜进度，通过主按钮续玩且不显示进度小字', () => {
    writeSokobanAttempt({ levelId: sokobanLevels[2]!.id, history: '' });
    const stored = window.sessionStorage.getItem(SOKOBAN_ATTEMPT_KEY);
    const onPractice = vi.fn();
    render(<HomePage client={clientStub()} onPractice={onPractice} />);
    select('推箱子');
    expect(entry('推箱子', '继续游戏')).toBeEnabled();
    expect(screen.queryByText(/第 3 关|已通关|推箱次数/)).not.toBeInTheDocument();
    fireEvent.click(entry('推箱子', '继续游戏'));
    expect(onPractice).toHaveBeenCalledWith('sokoban', 'card:sokoban');
    expect(window.sessionStorage.getItem(SOKOBAN_ATTEMPT_KEY)).toBe(stored);
  });

  it('规则窗口不要求昵称，Tab 循环且 Escape 将焦点还给规则按钮', () => {
    render(<HomePage client={clientStub()} />);
    select('四子连线');
    const origin = rules('四子连线');
    fireEvent.click(origin);
    const close = within(dialog()).getByRole('button', { name: '关闭玩法规则' });
    expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: 'ArrowDown' })).toBe(true);
    expect(close).toHaveFocus();
    expect(dialog()).toHaveTextContent('选择一列投放棋子');
    expect(document.querySelector('.point-lobby')).toHaveAttribute('inert');
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(close).toHaveFocus();
    closeDialog();
    expect(origin).toHaveFocus();
    expect(document.querySelector('.point-lobby')).not.toHaveAttribute('inert');
  });

  it.each([
    { width: 12, gutter: 'auto', reserve: '12px' },
    { width: 0, gutter: 'auto', reserve: '' },
    { width: 12, gutter: 'stable', reserve: '' },
  ])('规则窗口锁定文档滚动并恢复阅读位置（滚动条 $width px，槽位 $gutter）', ({ width, gutter, reserve }) => {
    const root = document.documentElement;
    const body = document.body;
    const originalRootStyle = root.style.cssText;
    const originalBodyStyle = body.style.cssText;
    const originalTop = root.scrollTop;
    const clientWidth = vi.spyOn(root, 'clientWidth', 'get').mockReturnValue(window.innerWidth - width);
    try {
      root.style.overflowY = 'scroll';
      root.style.scrollbarGutter = gutter;
      body.style.paddingInlineEnd = '6px';
      root.scrollTop = 240;
      render(<HomePage client={clientStub()} />);
      const trigger = rules('五子棋');
      fireEvent.click(trigger);
      expect(root).toHaveAttribute('data-lobby-scroll-locked');
      expect(root.style.getPropertyValue('--lobby-scroll-gutter')).toBe(reserve);
      expect(root.style.overflowY).toBe('scroll');
      expect(body.style.paddingInlineEnd).toBe('6px');
      expect(root.scrollTop).toBe(240);

      root.scrollTop = 180;
      closeDialog();
      expect(root).not.toHaveAttribute('data-lobby-scroll-locked');
      expect(root.style.getPropertyValue('--lobby-scroll-gutter')).toBe('');
      expect(root.style.overflowY).toBe('scroll');
      expect(root.style.scrollbarGutter).toBe(gutter);
      expect(body.style.paddingInlineEnd).toBe('6px');
      expect(root.scrollTop).toBe(240);
      expect(trigger).toHaveFocus();
    } finally {
      cleanup();
      clientWidth.mockRestore();
      root.style.cssText = originalRootStyle;
      body.style.cssText = originalBodyStyle;
      root.scrollTop = originalTop;
    }
  });

  it('浏览规则后保留顶栏未提交的昵称草稿', () => {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, '松影');
    render(<HomePage client={clientStub()} />);
    expect(nickname()).toHaveValue('松影');
    fireEvent.change(nickname(), { target: { value: '  山野  ' } });
    select('路墙棋');
    fireEvent.click(rules('路墙棋'));
    closeDialog();
    expect(nickname()).toHaveValue('  山野  ');
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('松影');
  });

  it('24 点没有昵称时聚焦顶部错误字段，填写后点击主按钮直接入房', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    select('24 点');
    fireEvent.click(entry('24 点'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(nickname()).toHaveFocus();
    expect(nickname()).toHaveAccessibleDescription('昵称请填写 1–16 个可显示字符');
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.change(nickname(), { target: { value: '小算' } });
    fireEvent.click(entry('24 点'));
    await waitFor(() => expect(client.createRoom).toHaveBeenCalledWith('小算', 'twenty-four'));
    await waitFor(() => expect(entry('24 点')).not.toHaveAttribute('aria-busy'));
  });

  it('主入口防止重复请求，失败就地反馈，原入口可重试', async () => {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, '旧昵称');
    let resolve: (result: Awaited<ReturnType<GameHallClient['createRoom']>>) => void = () => {};
    const createRoom = vi.fn<GameHallClient['createRoom']>()
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
      .mockResolvedValueOnce({ ok: true });
    const onFriendEntry = vi.fn();
    render(<HomePage client={clientStub({ createRoom })} onFriendEntry={onFriendEntry} />);
    fireEvent.change(nickname(), { target: { value: '  👨‍👩‍👧‍👦棋手  ' } });
    const create = entry('五子棋');
    create.focus();
    fireEvent.click(create);
    fireEvent.click(create);
    expect(fireEvent.keyDown(create, { key: 'ArrowRight' })).toBe(true);
    expect(create).toHaveFocus();
    select('四子连线');
    expect(nav().getByRole('button', { name: '五子棋', current: true })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(create).toHaveAttribute('aria-busy', 'true');
    expect(createRoom).toHaveBeenCalledExactlyOnceWith('👨‍👩‍👧‍👦棋手', 'gomoku');
    expect(onFriendEntry).toHaveBeenCalledWith('create:gomoku');
    await act(async () => resolve({ ok: false, error: {
      event: 'room:create', commandId: null, code: 'room_closed', message: '请稍后重试', retryable: true,
    } }));
    expect(stage().getByRole('alert')).toHaveTextContent('请稍后重试');
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('旧昵称');
    expect(create).toHaveFocus();
    fireEvent.click(create);
    await waitFor(() => expect(create).not.toHaveAttribute('aria-busy'));
    expect(createRoom).toHaveBeenCalledTimes(2);
    expect(entry('五子棋')).toHaveFocus();
  });

  it('八款在线游戏均从同一主按钮创建真实等待房', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    select('路墙棋');
    fireEvent.click(entry('路墙棋'));
    expect(nickname()).toHaveFocus();
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.change(nickname(), { target: { value: '山行' } });
    for (const name of titles.slice(0, 8)) {
      select(name);
      await act(async () => fireEvent.click(entry(name)));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
    expect(vi.mocked(client.createRoom).mock.calls).toEqual(entries.map((id) => ['山行', id]));
  });

  it('允许 16 个可显示字符，拦截空白和超长昵称', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    select('璀璨宝石');
    const valid = '棋'.repeat(15) + '👨‍👩‍👧‍👦';
    for (const value of ['   ', valid + '棋']) {
      fireEvent.change(nickname(), { target: { value } });
      fireEvent.click(entry('璀璨宝石'));
      expect(nickname()).toHaveFocus();
      expect(nickname()).toHaveAttribute('aria-invalid', 'true');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.change(nickname(), { target: { value: '  ' + valid + '  ' } });
    fireEvent.click(entry('璀璨宝石'));
    await waitFor(() => expect(client.createRoom).toHaveBeenCalledExactlyOnceWith(valid, 'splendor'));
    await waitFor(() => expect(entry('璀璨宝石')).not.toHaveAttribute('aria-busy'));
  });

  it('连接提示延迟，房间关闭通知可在在线状态确认', async () => {
    vi.useFakeTimers();
    const client = clientStub({ connection: 'connecting' });
    const { rerender } = render(<HomePage client={client} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(1_200));
    expect(screen.getByRole('status')).toHaveTextContent('正在连接实时服务');
    expect(screen.queryByRole('button', { name: '重新连接' })).not.toBeInTheDocument();
    const online = clientStub({ error: { event: 'room:closed', commandId: null, code: 'room_closed', message: '房间已经关闭', retryable: false, roomId: 'old' } });
    rerender(<HomePage client={online} />);
    expect(screen.getByRole('status')).toHaveTextContent('房间已经关闭');
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(online.clearError).toHaveBeenCalledTimes(1);
  });

  it('邀请码支持地址和会话码，输入法组字时不会提前建房或加入', async () => {
    window.history.replaceState(null, '', '/?practice=bogus#board');
    const client = clientStub({ session: { sessionId: 's', socketProof: 'A'.repeat(43), reconnectableRoomCode: 'ABC234' } });
    render(<HomePage client={client} />);
    fireEvent.compositionStart(nickname());
    fireEvent.change(nickname(), { target: { value: '棋手' } });
    fireEvent.click(entry('五子棋'));
    fireEvent.click(joinButton());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(client.joinRoom).not.toHaveBeenCalled();
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.compositionEnd(nickname());
    fireEvent.click(joinButton());
    expect(code()).toHaveValue('ABC234');
    expect(code()).toHaveFocus();
    fireEvent.change(code(), { target: { value: 'https://example.test/?room=gfk827' } });
    expect(code()).toHaveValue('GFK827');
    fireEvent.compositionStart(code());
    fireEvent.change(code(), { target: { value: 'gFk827' } });
    expect(code()).toHaveValue('gFk827');
    fireEvent.submit(screen.getByRole('form', { name: '加入好友房' }));
    closeDialog();
    expect(dialog()).toBeInTheDocument();
    expect(client.joinRoom).not.toHaveBeenCalled();
    fireEvent.compositionEnd(code());
    expect(code()).toHaveValue('GFK827');
    await act(async () => fireEvent.submit(screen.getByRole('form', { name: '加入好友房' })));
    expect(client.joinRoom).toHaveBeenCalledExactlyOnceWith('棋手', 'GFK827');
  });

  it('加入表单预填地址，验证字段、拦截重复提交并在失败后保留表单', async () => {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, '旧昵称');
    window.history.replaceState(null, '', '/?room=ABC234&other=1#board');
    let resolve: (result: Awaited<ReturnType<GameHallClient['joinRoom']>>) => void = () => {};
    const joinRoom = vi.fn<GameHallClient['joinRoom']>()
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
      .mockResolvedValueOnce({ ok: true });
    const onFriendEntry = vi.fn();
    render(<HomePage client={clientStub({ joinRoom })} onFriendEntry={onFriendEntry} />);
    expect(joinRoom).not.toHaveBeenCalled();
    const join = joinButton();
    fireEvent.click(join);
    expect(code()).toHaveValue('ABC234');
    expect(joinNickname()).toHaveValue('旧昵称');
    fireEvent.change(joinNickname(), { target: { value: '  ' } });
    fireEvent.click(confirmJoin());
    expect(joinNickname()).toHaveFocus();
    expect(joinNickname()).toHaveAccessibleDescription('昵称请填写 1–16 个可显示字符');
    fireEvent.change(joinNickname(), { target: { value: '棋手' } });
    fireEvent.change(code(), { target: { value: 'a1b' } });
    fireEvent.click(confirmJoin());
    expect(code()).toHaveFocus();
    expect(code()).toHaveAccessibleDescription('请输入完整的 6 位邀请码');
    expect(joinRoom).not.toHaveBeenCalled();
    fireEvent.change(code(), { target: { value: 'abC234' } });
    const confirm = confirmJoin();
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    fireEvent.submit(screen.getByRole('form', { name: '加入好友房' }));
    closeDialog();
    expect(dialog()).toBeInTheDocument();
    expect(joinRoom).toHaveBeenCalledExactlyOnceWith('棋手', 'ABC234');
    await act(async () => resolve({ ok: false, error: {
      event: 'room:join', commandId: null, code: 'room_closed', message: '找不到房间', retryable: true,
    } }));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('找不到房间');
    expect(confirm).toHaveFocus();
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('旧昵称');
    expect(window.location.search).toBe('?room=ABC234&other=1');
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(joinRoom.mock.calls).toEqual([['棋手', 'ABC234'], ['棋手', 'ABC234']]);
    expect(onFriendEntry).toHaveBeenCalledWith('join');
    expect(window.location.search).toBe('?other=1');
    expect(window.location.hash).toBe('#board');
    expect(join).toHaveFocus();
    expect(nickname()).toHaveValue('棋手');
  });
});
