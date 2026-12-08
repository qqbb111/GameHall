import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameHallClient } from './gamehall-client';
import type { SoloWorkerRequest, SoloWorkerResponse } from './solo-ai.worker';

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

  it('德州扑克练习可直接从地址打开，返回时保留邀请码与锚点', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234&practice=texas-holdem#board');
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { name: '德州扑克' })).toHaveAttribute('tabindex', '-1');
    expect(container.querySelectorAll('.poker-seat')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234');
    expect(window.location.hash).toBe('#board');
    act(() => {
      window.history.replaceState(null, '', '/?room=ABC234&practice=texas-holdem#board');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('heading', { name: '德州扑克' })).toHaveFocus();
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

  it('从等候房进入本机五子棋后，退出练习回到大厅原入口', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const home = { loading: true, room: null } as unknown as GameHallClient;
    mocks.useClient.mockReturnValue(home);
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '进入游戏：五子棋' }));
    mocks.useClient.mockReturnValue({ ...home, room: { roomId: 'room-gomoku', members: [], mySeat: 0 } });
    rerender(<App />);
    const start = screen.getByRole('button', { name: '房间内开始五子棋练习' });
    mocks.useClient.mockReturnValue(home);
    fireEvent.click(start);
    expect(window.location.search).toBe('?practice=gomoku');
    expect(await screen.findByRole('button', { name: '开始练习' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '进入游戏：五子棋' })).toHaveFocus());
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
    expect(await screen.findByRole('heading', { name: '与电脑练习 · 点格棋' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    expect(screen.getByRole('group', { name: '4乘4点、3乘3格子的点格棋棋盘' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=dots-and-boxes#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('group', { name: '4乘4点、3乘3格子的点格棋棋盘' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&practice=dots-and-boxes');
  });

  it('五子棋可由离线直达地址进入，保留已恢复好友房的返回入口', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    window.history.replaceState(null, '', '/?room=ABC234&practice=gomoku#board');
    mocks.useClient.mockReturnValue({ loading: true, room: { roomId: 'room', members: [], mySeat: 0 } } as unknown as GameHallClient);
    render(<App />);
    expect(await screen.findByRole('heading', { name: '五子棋' })).toBeInTheDocument();
    expect(await screen.findByText(/已恢复你的好友房/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    expect(screen.getByRole('grid', { name: '15乘15五子棋棋盘' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '返回对局' })[0]!);
    expect(screen.getByRole('heading', { name: 'room' })).toBeInTheDocument();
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

  it('24 点可离线直达、前进后退返回原 URL，已恢复房间时提示返回对局', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState(null, '', '/?room=ABC234&practice=twenty-four#board');
    mocks.useClient.mockReturnValue({ loading: true, room: { roomId: 'room', members: [], mySeat: 0 } } as unknown as GameHallClient);
    render(<App />);
    expect(await screen.findByRole('heading', { name: '24 点 · 单人练习' })).toBeInTheDocument();
    expect(screen.getByText(/已恢复你的好友房/)).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'room' })).toBeInTheDocument();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&practice=twenty-four#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(await screen.findByRole('heading', { name: '24 点 · 单人练习' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&practice=twenty-four');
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
