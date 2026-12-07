import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameHallClient } from './gamehall-client';
import { HomePage } from './HomePage';
import { NICKNAME_STORAGE_KEY } from './client-preferences';
import { SOKOBAN_ATTEMPT_KEY, writeSokobanAttempt } from './sokoban-progress';
import { sokobanLevels } from '@gamehall/game-core';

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
const card = (name: string) => screen.getByRole('article', { name });
const entry = (name: string, label = '进入游戏') => within(card(name)).getByRole('button', { name: `${label}：${name}` });
const nickname = () => screen.getByRole('textbox', { name: '玩家昵称' });
const code = () => screen.getByRole('textbox', { name: '房间邀请码' });
const dialog = () => screen.getByRole('dialog');
const closeDialog = () => fireEvent.keyDown(window, { key: 'Escape' });

describe('HomePage', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('按固定顺序为十款游戏各显示一个主入口、独立封面和次要规则入口', () => {
    render(<HomePage client={clientStub()} />);
    const lobby = screen.getByRole('region', { name: '游戏目录' });
    expect(within(lobby).getAllByRole('article').map((article) => within(article).getByRole('heading').textContent)).toEqual(titles);
    for (const name of titles) {
      expect(within(card(name)).getAllByRole('button')).toHaveLength(2);
      expect(card(name).querySelector('.game-artwork img')).toHaveAttribute('src', expect.stringMatching(/\.webp$/));
    }
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('进入游戏')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /收藏|随机|残局/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/已通关|本标签第|步数/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('更多玩法正在准备 · 5 款'));
    for (const name of ['围棋', '关牌', '炸金花', '罗松', '牛牛']) expect(screen.getByText(name)).toBeVisible();
  });

  it('离线时两个本地解谜仍能打开，八个等候房入口暂停', () => {
    const onPractice = vi.fn();
    const client = clientStub({ connection: 'offline' });
    render(<HomePage client={client} onPractice={onPractice} />);
    expect(nickname()).toBeEnabled();
    expect(code()).toBeEnabled();
    for (const name of titles.slice(0, 8)) {
      expect(entry(name)).toBeDisabled();
      fireEvent.click(entry(name));
    }
    fireEvent.click(entry('推箱子', '开始游戏'));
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
    expect(entry('推箱子', '继续游戏')).toBeEnabled();
    expect(screen.queryByText(/第 3 关|已通关|推箱次数/)).not.toBeInTheDocument();
    fireEvent.click(entry('推箱子', '继续游戏'));
    expect(onPractice).toHaveBeenCalledWith('sokoban', 'card:sokoban');
    expect(window.sessionStorage.getItem(SOKOBAN_ATTEMPT_KEY)).toBe(stored);
  });

  it('规则窗口不要求昵称，Tab 循环且 Escape 将焦点还给规则按钮', () => {
    render(<HomePage client={clientStub()} />);
    const origin = within(card('四子连线')).getByRole('button', { name: '查看四子连线玩法规则' });
    fireEvent.click(origin);
    const close = within(dialog()).getByRole('button', { name: '关闭玩法规则' });
    expect(close).toHaveFocus();
    expect(dialog()).toHaveTextContent('选择一列投放棋子');
    expect(document.querySelector('.site-shell')).toHaveAttribute('inert');
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(close).toHaveFocus();
    closeDialog();
    expect(origin).toHaveFocus();
    expect(document.querySelector('.site-shell')).not.toHaveAttribute('inert');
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
      const trigger = within(card('五子棋')).getByRole('button', { name: '查看五子棋玩法规则' });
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
    fireEvent.click(within(card('路墙棋')).getByRole('button', { name: '查看路墙棋玩法规则' }));
    closeDialog();
    expect(nickname()).toHaveValue('  山野  ');
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('松影');
  });

  it('24 点没有昵称时聚焦顶部错误字段，填写后点击卡片直接入房', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    fireEvent.click(entry('24 点'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(nickname()).toHaveFocus();
    expect(nickname()).toHaveAccessibleDescription('昵称请填写 1–16 个可显示字符');
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.change(nickname(), { target: { value: '小算' } });
    fireEvent.click(entry('24 点'));
    await waitFor(() => expect(client.createRoom).toHaveBeenCalledWith('小算', 'twenty-four'));
    await waitFor(() => expect(screen.queryByText('正在入房')).not.toBeInTheDocument());
  });

  it('点击卡片防止重复请求，失败就地反馈，原卡片可重试', async () => {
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
    fireEvent.click(entry('四子连线'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(create).toHaveAttribute('aria-busy', 'true');
    expect(createRoom).toHaveBeenCalledExactlyOnceWith('👨‍👩‍👧‍👦棋手', 'gomoku');
    expect(onFriendEntry).toHaveBeenCalledWith('create:gomoku');
    await act(async () => resolve({ ok: false, error: {
      event: 'room:create', commandId: null, code: 'room_closed', message: '请稍后重试', retryable: true,
    } }));
    expect(within(card('五子棋')).getByRole('alert')).toHaveTextContent('请稍后重试');
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('旧昵称');
    expect(create).toHaveFocus();
    fireEvent.click(create);
    await waitFor(() => expect(create).not.toHaveAttribute('aria-busy'));
    expect(createRoom).toHaveBeenCalledTimes(2);
    expect(entry('五子棋')).toHaveFocus();
  });

  it('八款在线卡片均用同一主入口直接创建真实等待房', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
    fireEvent.click(entry('路墙棋'));
    expect(nickname()).toHaveFocus();
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.change(nickname(), { target: { value: '山行' } });
    for (const name of titles.slice(0, 8)) {
      await act(async () => fireEvent.click(entry(name)));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
    expect(vi.mocked(client.createRoom).mock.calls).toEqual(entries.map((id) => ['山行', id]));
  });

  it('允许 16 个可显示字符，拦截空白和超长昵称', async () => {
    const client = clientStub();
    render(<HomePage client={client} />);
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
    await waitFor(() => expect(screen.queryByText('正在入房')).not.toBeInTheDocument());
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

  it('邀请码支持链接和会话码，昵称中文组字时不会提前加入', () => {
    window.history.replaceState(null, '', '/?practice=bogus#board');
    const client = clientStub({ session: { sessionId: 's', socketProof: 'A'.repeat(43), reconnectableRoomCode: 'ABC234' } });
    render(<HomePage client={client} />);
    expect(code()).toHaveValue('ABC234');
    fireEvent.change(code(), { target: { value: 'https://example.test/?room=gfk827' } });
    expect(code()).toHaveValue('GFK827');
    fireEvent.compositionStart(nickname());
    fireEvent.change(nickname(), { target: { value: '棋手' } });
    fireEvent.click(entry('五子棋'));
    fireEvent.submit(screen.getByRole('form', { name: '加入好友房' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(client.joinRoom).not.toHaveBeenCalled();
    expect(client.createRoom).not.toHaveBeenCalled();
    fireEvent.compositionEnd(nickname());
    fireEvent.compositionStart(code());
    fireEvent.change(code(), { target: { value: 'gFk827' } });
    expect(code()).toHaveValue('gFk827');
    fireEvent.submit(screen.getByRole('form', { name: '加入好友房' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.compositionEnd(code());
    expect(code()).toHaveValue('GFK827');
    fireEvent.submit(screen.getByRole('form', { name: '加入好友房' }));
    expect(dialog()).toHaveTextContent('GFK827');
  });

  it('加入失败时保留邀请码和面板，成功后只清除 room 查询参数', async () => {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, '旧昵称');
    window.history.replaceState(null, '', '/?room=ABC234&other=1#board');
    const joinRoom = vi.fn<GameHallClient['joinRoom']>()
      .mockResolvedValueOnce({ ok: false, error: { event: 'room:join', commandId: null, code: 'room_closed', message: '找不到房间', retryable: true } })
      .mockResolvedValueOnce({ ok: true });
    const onFriendEntry = vi.fn();
    render(<HomePage client={clientStub({ joinRoom })} onFriendEntry={onFriendEntry} />);
    fireEvent.change(nickname(), { target: { value: '棋手' } });
    fireEvent.change(code(), { target: { value: 'a1b' } });
    const join = screen.getByRole('button', { name: '加入房间' });
    fireEvent.click(join);
    expect(code()).toHaveFocus();
    expect(code()).toHaveAccessibleDescription('请输入完整的 6 位邀请码');
    fireEvent.change(code(), { target: { value: 'abC234' } });
    fireEvent.click(join);
    const confirm = within(dialog()).getByRole('button', { name: '确认加入' });
    expect(confirm).toHaveFocus();
    fireEvent.click(confirm);
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('找不到房间');
    expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('旧昵称');
    expect(window.location.search).toBe('?room=ABC234&other=1');
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(joinRoom.mock.calls).toEqual([['棋手', 'ABC234'], ['棋手', 'ABC234']]);
    expect(onFriendEntry).toHaveBeenCalledWith('join');
    expect(window.location.search).toBe('?other=1');
    expect(window.location.hash).toBe('#board');
    expect(join).toHaveFocus();
  });
});
