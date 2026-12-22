import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTexasHoldemAction } from '@gamehall/game-core';
import type { GameHallClient } from './gamehall-client';
import { createPokerPractice, readPokerPractice, savePokerPractice } from './poker-practice';
import type { SoloWorkerRequest, SoloWorkerResponse } from './solo-ai.worker';
import { pushPracticeAddress, readPracticeAddress } from './solo-navigation';

const mocks = vi.hoisted(() => ({ useClient: vi.fn(), realLobby: false }));
vi.mock('./gamehall-client', () => ({ useGameHallClient: mocks.useClient }));
vi.mock('./LobbyPointCloud', () => ({ default: () => null }));
vi.mock('./HomePage', async (importOriginal) => {
  const { HomePage } = await importOriginal<typeof import('./HomePage')>();
  return {
    HomePage: (props: React.ComponentProps<typeof HomePage>) => mocks.realLobby
      ? <HomePage {...props} />
      : <main><h1 tabIndex={-1}>home</h1><button onClick={() => props.onPractice?.('connect-four')}>practice</button>
        <button data-friend-origin="create:gomoku" onClick={() => props.onFriendEntry?.('create:gomoku')}>进入游戏：五子棋</button>
        <button data-practice-game="twenty-four" onClick={() => props.onPractice?.('twenty-four')}>practice 24</button></main>,
  };
});
vi.mock('./RoomPage', () => ({ RoomPage: ({ onPractice }: { onPractice: (game: 'gomoku') => void }) =>
  <main><h1>room</h1><button onClick={() => onPractice('gomoku')}>房间内开始五子棋练习</button></main> }));

import { App } from './App';

function openOptions() {
  const button = screen.getByRole('button', { name: '房间选项' });
  const dialog = document.getElementById(button.getAttribute('aria-controls')!) as HTMLDialogElement;
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => { dialog.removeAttribute('open'); fireEvent(dialog, new Event('close')); };
  fireEvent.click(button);
  return within(dialog);
}

const waitingRoom = { roomId: 'room-gomoku', gameId: 'gomoku' as const, status: 'waiting' as const, code: 'ABC234',
  version: 1, members: [], hostSeat: 0, mySeat: 0, serverTimeMs: 0, restartDeadlineMs: null, pauseReason: null };

function pendingSuccess() {
  let resolve!: (ack: { ok: true }) => void;
  const promise = new Promise<{ ok: true }>((done) => { resolve = done; });
  return { promise, resolve };
}

class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<SoloWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  request: SoloWorkerRequest | null = null;
  terminated = false;
  constructor() { super(); FakeWorker.instances.push(this); }
  postMessage(request: SoloWorkerRequest) { this.request = request; }
  terminate() { this.terminated = true; }
  reply(response: Omit<SoloWorkerResponse, 'requestId'>) {
    this.onmessage?.({ data: { requestId: this.request!.requestId, ...response } } as MessageEvent<SoloWorkerResponse>);
  }
}

describe('practice browser navigation with real board', () => {
  afterEach(() => {
    FakeWorker.instances = [];
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    mocks.useClient.mockReset();
    mocks.realLobby = false;
    vi.unstubAllGlobals();
  });

  it('德州扑克直达练习先回同游戏本机等待房，离开才回大厅并保留邀请码与锚点', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234&practice=texas-holdem#board');
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { name: '德州扑克' })).toHaveAttribute('tabindex', '-1');
    expect(container.querySelectorAll('.poker-seat')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    expect(screen.getByRole('heading', { name: '德州扑克 · 本机等待房' })).toBeVisible();
    expect(screen.queryByText('邀请码')).not.toBeInTheDocument();
    expect(window.location.search).toContain('practice=texas-holdem');
    fireEvent.click(openOptions().getByRole('button', { name: '离开房间' }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234');
    expect(window.location.hash).toBe('#board');
    act(() => {
      window.history.replaceState(null, '', '/?room=ABC234&practice=texas-holdem#board');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('heading', { name: '德州扑克' })).toHaveFocus();
  });

  it('本机等待房明确开局时不续接德州终局，刷新练习路由时保留当前结算', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const saved = createPokerPractice({ count: 1, difficulty: 'normal', advice: false }, () => .4);
    const shove = applyTexasHoldemAction(saved.state, 0, { type: 'allIn' });
    if (!shove.ok) throw new Error(shove.error.message);
    const complete = applyTexasHoldemAction(shove.state, 1, { type: 'call' });
    if (!complete.ok || complete.state.phase !== 'finished') throw new Error('bad finish fixture');
    const finished = { ...saved, revision: 3, state: complete.state };
    savePokerPractice(finished);
    window.history.replaceState(null, '', '/?practice=texas-holdem');
    mocks.useClient.mockReturnValue({ room: null });
    const direct = render(<App />);
    expect(screen.getByRole('button', { name: '结算明细' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    expect(readPokerPractice()).toMatchObject({ revision: 1, state: { phase: 'preflop' } });
    expect(screen.queryByRole('button', { name: '结算明细' })).not.toBeInTheDocument();
    direct.unmount();
    savePokerPractice(finished);
    render(<App />);
    expect(readPracticeAddress().fromLocalWaiting).toBe(true);
    expect(screen.getByRole('button', { name: '结算明细' })).toBeVisible();
    expect(readPokerPractice()).toEqual(finished);
  });

  it('推箱子离线入口、直达地址与浏览器前进后退保留原参数及入口焦点', async () => {
    mocks.realLobby = true;
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234#board');
    mocks.useClient.mockReturnValue({ loading: true, room: null, connection: 'offline' } as unknown as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '推箱子' }));
    fireEvent.click(screen.getByRole('button', { name: '开始游戏：推箱子' }));
    expect(screen.getByRole('heading', { name: '推箱子 · 十关挑战' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&practice=sokoban');
    act(() => { window.history.replaceState(null, '', '/?room=ABC234#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('button', { name: '推箱子', current: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^(开始|继续)游戏：推箱子$/ })).toHaveFocus();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=sokoban#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: '推箱子 · 十关挑战' })).toHaveFocus();
  });

  it('好友加入时可继续练习，离座收起入口，再次加入可从常驻按钮回房', async ({ onTestFinished }) => {
    const proto = HTMLDialogElement.prototype;
    const originals = { showModal: proto.showModal, close: proto.close };
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
    onTestFinished(() => { Object.assign(proto, originals); });
    vi.stubGlobal('scrollTo', vi.fn());
    const ack = pendingSuccess();
    const setRoomPractice = vi.fn().mockReturnValue(ack.promise);
    const client = { loading: false, connection: 'online', room: waitingRoom, setRoomPractice };
    mocks.useClient.mockReturnValue(client);
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '房间内开始五子棋练习' }));
    const me = { seat: 0, nickname: '青禾', online: true };
    const friend = { seat: 1, nickname: '云舒', online: true };
    function members(...guests: typeof me[]) {
      mocks.useClient.mockReturnValue({ ...client, room: { ...waitingRoom, version: 2, practiceSeat: 0, members: [me, ...guests] } });
      rerender(<App />);
    }
    members();
    const start = await screen.findByRole('button', { name: '开始练习' });
    const arrival = () => screen.getByRole('dialog', { name: '云舒已加入等待房' });
    members(friend);
    fireEvent.click(within(arrival()).getByRole('button', { name: '继续练习' }));
    members({ ...friend });
    expect(screen.queryByText('云舒已加入等待房')).not.toBeInTheDocument();
    expect(start).toBeVisible();
    expect(screen.getByRole('button', { name: '回房间' })).toBeVisible();
    expect(setRoomPractice).not.toHaveBeenCalled();
    members();
    expect(screen.queryByRole('button', { name: '回房间' })).toBeNull();
    members(friend);
    fireEvent(arrival(), new Event('cancel', { cancelable: true }));
    expect(screen.getByRole('button', { name: '回房间' })).toBeVisible();
    members({ ...friend, online: false });
    expect(screen.queryByRole('button', { name: '回房间' })).toBeNull();
    members({ ...friend, nickname: '小满' });
    expect(screen.getByRole('dialog', { name: '小满已加入等待房' })).toBeVisible();
    members();
    expect(screen.queryByText('小满已加入等待房')).toBeNull();
    members(friend);
    fireEvent.click(within(arrival()).getByRole('button', { name: '继续练习' }));
    fireEvent.click(screen.getByRole('button', { name: '回房间' }));
    expect(setRoomPractice).toHaveBeenCalledExactlyOnceWith('exit');
    expect(screen.getByText('正在返回等待房…')).toBeVisible();
    await act(async () => ack.resolve({ ok: true }));
    expect(await screen.findByRole('heading', { name: 'room' })).toBeVisible();
  });

  it('从等待房进入本机练习保留邀请，成功退出练习才回到原等待房', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const ack = pendingSuccess();
    const setRoomPractice = vi.fn().mockReturnValue(ack.promise);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
    const client = { loading: false, connection: 'online', room: waitingRoom, setRoomPractice };
    mocks.useClient.mockReturnValue(client);
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '房间内开始五子棋练习' }));
    mocks.useClient.mockReturnValue({ ...client, room: { ...waitingRoom, version: 2, practiceSeat: 0 } });
    rerender(<App />);
    expect(window.location.search).toBe('?practice=gomoku');
    expect(await screen.findByRole('button', { name: '开始练习' })).toBeVisible();
    expect(readPracticeAddress().room).toMatchObject({ roomId: waitingRoom.roomId, code: waitingRoom.code });
    const options = openOptions();
    await act(async () => fireEvent.click(options.getByRole('button', { name: '复制邀请链接' })));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?room=ABC234`);
    fireEvent.click(options.getByRole('button', { name: '关闭房间选项' }));
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    expect(screen.getByText('正在返回等待房…')).toBeVisible();
    expect(window.location.search).toBe('?practice=gomoku');
    expect(setRoomPractice).toHaveBeenCalledExactlyOnceWith('exit');
    await act(async () => {
      mocks.useClient.mockReturnValue({ ...client, room: { ...waitingRoom, version: 3, practiceSeat: null } });
      rerender(<App />);
      ack.resolve({ ok: true });
    });
    expect(await screen.findByRole('heading', { name: 'room' })).toBeVisible();
    expect(window.location.search).toBe('');
  });

  it('Back 卸载旧电脑请求，Forward 从存档继续且忽略旧回包', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234#top');
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    fireEvent.click(screen.getByRole('button', { name: '投放第 1 列' }));
    await waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    const old = FakeWorker.instances[0]!;

    act(() => { window.history.replaceState(null, '', '/?room=ABC234#top'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(old.terminated).toBe(true);
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=connect-four#top'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('grid', { name: /已投放 1 枚棋子/ })).toBeInTheDocument();
    await waitFor(() => expect(FakeWorker.instances).toHaveLength(2));
    act(() => old.reply({ action: { type: 'drop', col: 2 } }));
    expect(screen.getByRole('grid', { name: /已投放 1 枚棋子/ })).toBeInTheDocument();
    act(() => FakeWorker.instances[1]!.reply({ action: { type: 'drop', col: 1 } }));
    expect(screen.getByRole('grid', { name: /已投放 2 枚棋子/ })).toBeInTheDocument();
  });

  it('点格棋直达地址与浏览器前进后退恢复练习入口', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234&practice=dots-and-boxes#board');
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    render(<App />);
    expect(await screen.findByRole('heading', { name: '点格棋' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    expect(screen.getByRole('group', { name: '4乘4点、3乘3格子的点格棋棋盘' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=dots-and-boxes#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('group', { name: '4乘4点、3乘3格子的点格棋棋盘' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&practice=dots-and-boxes');
  });

  it('未绑定的五子棋直达练习与另一个已恢复房间独立', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    window.history.replaceState(null, '', '/?room=ABC234&practice=gomoku#board');
    const setRoomPractice = vi.fn();
    mocks.useClient.mockReturnValue({ loading: true, room: waitingRoom, setRoomPractice });
    render(<App />);
    expect(await screen.findByRole('heading', { name: '五子棋' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    expect(screen.getByRole('grid', { name: '15乘15五子棋棋盘' })).toBeInTheDocument();
    expect(screen.queryByText(/已恢复你的好友房/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    expect(screen.getByRole('heading', { name: '五子棋 · 本机等待房' })).toBeVisible();
    expect(setRoomPractice).not.toHaveBeenCalled();
    fireEvent.click(openOptions().getByRole('button', { name: '离开房间' }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '返回好友房' }));
    expect(screen.getByRole('heading', { name: 'room' })).toBeVisible();
  });

  it('普通五子棋直达页无需等大厅连接即可落子，拿到访客会话后评估当前棋面', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion') }));
    const position = '.'.repeat(112) + 'b' + '.'.repeat(112);
    const fetchOdds = vi.fn(async () => Response.json({ position, rates: { black: .7, draw: .2, white: .1 } }));
    vi.stubGlobal('fetch', fetchOdds);
    window.history.replaceState(null, '', '/?practice=gomoku');
    mocks.useClient.mockReturnValue({ loading: true, connection: 'connecting', room: null, session: null } as GameHallClient);
    const view = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    fireEvent.click(screen.getByRole('gridcell', { name: /空位，H8$/ }));
    expect(screen.getByRole('gridcell', { name: /黑子，最近一步，H8/ })).toBeVisible();
    expect(fetchOdds).not.toHaveBeenCalled();
    mocks.useClient.mockReturnValue({ loading: false, connection: 'connecting', room: null,
      session: { sessionId: 'test', socketProof: 'A'.repeat(43), reconnectableRoomCode: null } } as GameHallClient);
    view.rerender(<App />);
    const odds = screen.getByRole('group', { name: '预计胜率' });
    await waitFor(() => expect(odds).toHaveTextContent('黑胜 70%和棋 20%白胜 10%'));
    expect(fetchOdds).toHaveBeenCalledExactlyOnceWith('/api/practice/gomoku/odds', expect.objectContaining({
      body: JSON.stringify({ moves: [{ row: 7, col: 7 }] }), headers: expect.objectContaining({ 'x-gamehall-socket-proof': 'A'.repeat(43) }),
    }));
  });

  it('24 点可离线直达，前进后退保留原 URL 且无需接管好友房', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234&practice=twenty-four#board');
    mocks.useClient.mockReturnValue({ loading: true, room: { roomId: 'room', members: [], mySeat: 0 } } as unknown as GameHallClient);
    render(<App />);
    expect(await screen.findByRole('heading', { name: '24 点 · 单人练习' })).toBeInTheDocument();
    expect(screen.queryByText(/已恢复你的好友房/)).not.toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=twenty-four#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('heading', { name: '24 点 · 单人练习' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&practice=twenty-four');
  });

  it('刷新后有原房绑定，可离线继续，退出失败保留练习，另一标签解除练习时自动返回', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('Worker', FakeWorker);
    pushPracticeAddress('gomoku', { roomId: waitingRoom.roomId, code: waitingRoom.code, enteredVersion: 2 });
    const setRoomPractice = vi.fn().mockResolvedValue({ ok: false, error: { message: '等待房已更新，请重试' } });
    const reconnect = vi.fn();
    const active = { ...waitingRoom, version: 2, practiceSeat: 0 };
    const offline = { loading: true, connection: 'offline', room: null, setRoomPractice, reconnect };
    const online = { ...offline, loading: false, connection: 'online', room: active };
    mocks.useClient.mockReturnValue(offline);
    const { rerender } = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    fireEvent.click(screen.getByRole('gridcell', { name: /空位，H8$/ }));
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    expect(screen.getByText('等待连接恢复后可返回原等待房。')).toBeVisible();
    expect(setRoomPractice).not.toHaveBeenCalled();
    expect(readPracticeAddress().room?.roomId).toBe(waitingRoom.roomId);
    mocks.useClient.mockReturnValue({ ...offline, connection: 'connecting' });
    rerender(<App />);
    expect(screen.getByRole('button', { name: '正在重新连接…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '重试返回' })).not.toBeInTheDocument();
    mocks.useClient.mockReturnValue(online);
    rerender(<App />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '重试返回' })));
    expect(screen.getByText('等待房已更新，请重试')).toBeVisible();
    expect(screen.getByRole('gridcell', { name: /黑子，最近一步，H8/ })).toBeVisible();
    expect(setRoomPractice).toHaveBeenCalledExactlyOnceWith('exit');
    mocks.useClient.mockReturnValue({ ...online, room: { ...active, version: 3, practiceSeat: null } });
    rerender(<App />);
    expect(await screen.findByRole('heading', { name: 'room' })).toBeVisible();
    expect(setRoomPractice).toHaveBeenCalledTimes(1);
  });

  it('绑定练习的浏览器后退先等待退出确认，前进用同一房间进入，不丢其他地址参数', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState({ outside: 'keep' }, '', '/?room=ABC234&theme=paper#top');
    pushPracticeAddress('gomoku', { roomId: waitingRoom.roomId, code: waitingRoom.code, enteredVersion: 2 });
    const practiceHistoryLength = window.history.length;
    const leaving = pendingSuccess();
    const reentering = pendingSuccess();
    const setRoomPractice = vi.fn((action: string) => action === 'exit' ? leaving.promise : reentering.promise);
    const client = { loading: false, connection: 'online', room: { ...waitingRoom, version: 2, practiceSeat: 0 }, setRoomPractice };
    mocks.useClient.mockReturnValue(client);
    const { rerender } = render(<App />);
    expect(await screen.findByRole('heading', { name: '五子棋' })).toBeVisible();
    act(() => window.history.back());
    await waitFor(() => expect(setRoomPractice).toHaveBeenCalledExactlyOnceWith('exit'));
    expect(window.history.length).toBe(practiceHistoryLength);
    expect(readPracticeAddress().room?.roomId).toBe(waitingRoom.roomId);
    await act(async () => {
      mocks.useClient.mockReturnValue({ ...client, room: { ...waitingRoom, version: 3, practiceSeat: null } });
      rerender(<App />);
      leaving.resolve({ ok: true });
    });
    expect(await screen.findByRole('heading', { name: 'room' })).toBeVisible();
    expect(window.location.search).toBe('?room=ABC234&theme=paper');
    act(() => window.history.forward());
    await waitFor(() => expect(setRoomPractice.mock.calls).toEqual([['exit'], ['enter']]));
    await act(async () => {
      mocks.useClient.mockReturnValue({ ...client, room: { ...waitingRoom, version: 4, practiceSeat: 0 } });
      rerender(<App />);
      reentering.resolve({ ok: true });
    });
    expect(await screen.findByRole('heading', { name: '五子棋' })).toBeVisible();
    expect(readPracticeAddress().room?.code).toBe('ABC234');
    expect(window.location.hash).toBe('#top');
    expect(window.history.state.outside).toBe('keep');
  });

  it('已下线的残局路由回到大厅并保留存档、邀请码和锚点', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const key = 'gamehall:connect-four-puzzles:attempt:v1';
    window.sessionStorage.setItem(key, 'legacy data');
    window.history.replaceState(null, '', '/?room=ABC234&practice=connect-four-puzzles#board');
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    render(<App />);
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=twenty-four#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: '24 点 · 单人练习' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=connect-four-puzzles#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(key)).toBe('legacy data');
    expect(window.location.search).toContain('room=ABC234');
    expect(window.location.hash).toBe('#board');
  });
});
