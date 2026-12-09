import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameHallClient } from './gamehall-client';
import { NICKNAME_STORAGE_KEY } from './client-preferences';

const mocks = vi.hoisted(() => ({ useClient: vi.fn(), hidePractice: false, hideOrigin: false }));

vi.mock('./gamehall-client', () => ({ useGameHallClient: mocks.useClient }));
vi.mock('./HomePage', () => ({ HomePage: ({ onPractice, onFriendEntry }: {
  onPractice: (game: 'connect-four' | 'sokoban' | 'lights-out', origin: string) => void;
  onFriendEntry: (origin: string) => void;
}) => <main><h1 tabIndex={-1}>home</h1>
  <button data-friend-origin="create:gomoku" onClick={() => onFriendEntry('create:gomoku')}>创建五子棋房间</button>
  {!mocks.hidePractice && <button data-practice-game="connect-four" data-practice-origin={mocks.hideOrigin ? undefined : 'card:connect-four'} onClick={() => onPractice('connect-four', 'card:connect-four')}>practice</button>}
  <button data-practice-game="sokoban" data-practice-origin="card:sokoban" onClick={() => onPractice('sokoban', 'card:sokoban')}>进入推箱子</button>
  <button data-practice-game="lights-out" data-practice-origin="card:lights-out" onClick={() => onPractice('lights-out', 'card:lights-out')}>进入连灯</button>
</main> }));
vi.mock('./RoomPage', () => ({ RoomPage: () => <main><h1>room</h1></main> }));
vi.mock('./SoloPracticePage', () => ({ SoloPracticePage: ({ gameId, recoveredRoom, onExit }: { gameId: string; recoveredRoom: boolean; onExit: () => void }) => <main><h1 tabIndex={-1}>solo {gameId}</h1>{recoveredRoom && <p>recovered</p>}<button onClick={onExit}>exit</button></main> }));
vi.mock('./SokobanPracticePage', () => ({ SokobanPracticePage: ({ onExit }: { onExit: () => void }) => <main><h1 tabIndex={-1}>sokoban</h1><button onClick={onExit}>exit sokoban</button></main> }));
vi.mock('./LightsOutPracticePage', () => ({ LightsOutPracticePage: ({ onExit }: { onExit: () => void }) => <main><h1 tabIndex={-1}>lights-out</h1><button onClick={onExit}>exit lights-out</button></main> }));

import { App } from './App';

describe('App nickname persistence', () => {
  it('触摸打开控件后，Tab 与方向键可以重新启用键盘焦点提示', () => {
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    const { unmount } = render(<App />);
    const root = document.documentElement;
    const button = screen.getByRole('button', { name: '创建五子棋房间' });
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    expect(root).toHaveAttribute('data-pointer-input');
    fireEvent.keyDown(button, { key: 'Enter', isComposing: true });
    expect(root).toHaveAttribute('data-pointer-input');
    fireEvent.keyDown(button, { key: 'Tab' });
    expect(root).not.toHaveAttribute('data-pointer-input');
    fireEvent.pointerDown(button);
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    expect(root).not.toHaveAttribute('data-pointer-input');
    fireEvent.pointerDown(button);
    unmount();
    expect(root).not.toHaveAttribute('data-pointer-input');
  });
  it('keeps zoom locked across mobile lobby, room and practice navigation', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(any-pointer: coarse)' }));
    mocks.useClient.mockReturnValue({ room: null });
    const view = render(<App />);
    function expectPinchBlocked() {
      const gesture = new Event('gesturestart', { cancelable: true, bubbles: true });
      screen.getByRole('main').dispatchEvent(gesture);
      expect(gesture.defaultPrevented).toBe(true);
    }
    expectPinchBlocked();
    mocks.useClient.mockReturnValue({ room: { roomId: 'test', members: [] } });
    view.rerender(<App />);
    expect(screen.getByRole('heading', { name: 'room' })).toBeInTheDocument();
    expectPinchBlocked();
    mocks.useClient.mockReturnValue({ room: null });
    view.rerender(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    expect(screen.getByRole('heading', { name: 'solo connect-four' })).toBeInTheDocument();
    expectPinchBlocked();
  });
  afterEach(() => {
    window.localStorage.clear();
    mocks.useClient.mockReset();
    mocks.hidePractice = false;
    mocks.hideOrigin = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('房间快照出现后保存服务端确认的本人昵称', async () => {
    mocks.useClient.mockReturnValue({
      loading: false,
      room: {
        roomId: 'room', code: 'ABC234', gameId: 'gomoku', status: 'waiting', version: 1,
        hostSeat: 0, mySeat: 1, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 1_000,
        members: [
          { seat: 0, nickname: '好友', ready: false, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
          { seat: 1, nickname: '规范化昵称', ready: false, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
        ],
      },
    } as unknown as GameHallClient);

    render(<App />);
    await waitFor(() => expect(window.localStorage.getItem(NICKNAME_STORAGE_KEY)).toBe('规范化昵称'));
  });

  it('会话尚在加载时仍能练习；迟到的好友房恢复不会打断已选择的练习', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    window.history.replaceState({ previous: 7 }, '', '/?room=ABC234&theme=dark#top');
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({ previous: 7 }, '', '/?room=ABC234&theme=dark#top');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    mocks.useClient.mockReturnValue({ loading: true, room: null } as unknown as GameHallClient);
    const { rerender } = render(<App />);
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    expect(screen.getByRole('heading', { name: 'solo connect-four' })).toHaveFocus();
    expect(window.location.search).toBe('?room=ABC234&theme=dark&practice=connect-four');
    expect(window.location.hash).toBe('#top');
    expect(window.history.state.previous).toBe(7);
    const room = { roomId: 'late', members: [], mySeat: 0 };
    mocks.useClient.mockReturnValue({ loading: false, room } as unknown as GameHallClient);
    rerender(<App />);
    expect(screen.getByText('recovered')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'room' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    expect(screen.getByRole('heading', { name: 'room' })).toBeInTheDocument();
    expect(window.location.search).toBe('?room=ABC234&theme=dark');
    act(() => { window.history.replaceState({ forwarded: true }, '', '/?room=ABC234&theme=dark&practice=connect-four#top'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'solo connect-four' })).toBeInTheDocument();
    expect(screen.getByText('recovered')).toBeInTheDocument();
  });

  it('直接练习链接可刷新进入，返回时仅移除 practice；未知值回首页', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const back = vi.spyOn(window.history, 'back');
    window.history.replaceState({ source: 'external' }, '', '/?room=ZZZ234&practice=reversi&theme=dark#board');
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    const { rerender } = render(<App />);
    expect(screen.getByRole('heading', { name: 'solo reversi' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'home' })).toHaveFocus();
    expect(window.location.search).toBe('?room=ZZZ234&theme=dark');
    expect(window.location.hash).toBe('#board');
    expect(window.history.state).toEqual({ source: 'external' });
    expect(back).not.toHaveBeenCalled();
    act(() => { window.history.replaceState(null, '', '/?practice=unknown'); window.dispatchEvent(new PopStateEvent('popstate')); });
    rerender(<App />);
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
  });

  it('浏览器返回和前进保留原滚动，返回聚焦旧入口，前进聚焦练习标题', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState(null, '', '/#top');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    window.history.replaceState(null, '', '/#top');
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    expect(scrollTo).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    expect(screen.getByRole('heading', { name: 'home' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'practice' })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledOnce();
    act(() => { window.history.replaceState(null, '', '/?practice=connect-four#top'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'solo connect-four' })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledOnce();
  });

  it('推箱子的前进和后退保留地址并把原入口滚入视野', () => {
    const scrollTo = vi.fn();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    vi.stubGlobal('scrollTo', scrollTo);
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({ previous: 7 }, '', '/?room=ABC234&theme=dark#board');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    try {
      window.history.replaceState({ previous: 7 }, '', '/?room=ABC234&theme=dark#board');
      mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: '进入推箱子' }));
      expect(screen.getByRole('heading', { name: 'sokoban' })).toHaveFocus();
      expect(window.location.search).toBe('?room=ABC234&theme=dark&practice=sokoban');
      expect(window.location.hash).toBe('#board');
      fireEvent.click(screen.getByRole('button', { name: 'exit sokoban' }));
      const entry = screen.getByRole('button', { name: '进入推箱子' });
      expect(entry).toHaveFocus();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      expect(scrollTo).toHaveBeenCalledTimes(1);
      act(() => { window.history.replaceState(null, '', '/?room=ABC234&theme=dark&practice=sokoban#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
      expect(screen.getByRole('heading', { name: 'sokoban' })).toHaveFocus();
      act(() => { window.history.replaceState(null, '', '/?room=ABC234&theme=dark#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
      expect(screen.getByRole('button', { name: '进入推箱子' })).toHaveFocus();
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    } finally {
      scrollIntoView.mockRestore();
    }
  });

  it('连灯保留房间参数和锚点，浏览器返回前进仍回到原入口', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState(null, '', '/?room=ABC234&theme=dark#board');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    window.history.replaceState(null, '', '/?room=ABC234&theme=dark#board');
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '进入连灯' }));
    expect(screen.getByRole('heading', { name: 'lights-out' })).toHaveFocus();
    expect(window.location.search).toBe('?room=ABC234&theme=dark&practice=lights-out');
    expect(window.location.hash).toBe('#board');
    fireEvent.click(screen.getByRole('button', { name: 'exit lights-out' }));
    expect(screen.getByRole('button', { name: '进入连灯' })).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&theme=dark&practice=lights-out#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'lights-out' })).toHaveFocus();
    act(() => { window.history.replaceState(null, '', '/?room=ABC234&theme=dark#board'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('button', { name: '进入连灯' })).toHaveFocus();
    scroll.mockRestore();
  });

  it('返回时优先聚焦原卡片，原标记不可用时按玩法定位入口', () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    expect(screen.getByRole('button', { name: 'practice' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    mocks.hideOrigin = true;
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    expect(screen.getByRole('button', { name: 'practice' })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('返回大厅时原练习入口消失则聚焦标题，普通刷新不抢焦点', () => {
    const scrollTo = vi.fn();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    vi.stubGlobal('scrollTo', scrollTo);
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    window.history.replaceState(null, '', '/');
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    mocks.hidePractice = true;
    act(() => { window.history.replaceState(null, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('heading', { name: 'home' })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByRole('heading', { name: 'home' }));
    mocks.hidePractice = false;
    act(() => { window.history.replaceState(null, '', '/?practice=connect-four'); window.dispatchEvent(new PopStateEvent('popstate')); });
    const heading = screen.getByRole('heading', { name: 'solo connect-four' });
    heading.focus();
    rerender(<App />);
    expect(heading).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    scrollIntoView.mockRestore();
  });

  it('离开房间回首页只在页面切换时重置滚动和标题焦点', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    mocks.useClient.mockReturnValue({ loading: false, room: { roomId: 'one', members: [], mySeat: 0 } } as unknown as GameHallClient);
    const { rerender } = render(<App />);
    mocks.useClient.mockReturnValue({ loading: false, room: null } as unknown as GameHallClient);
    rerender(<App />);
    expect(screen.getByRole('heading', { name: 'home' })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    scrollTo.mockClear();
    rerender(<App />);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('从练习返回可见的原入口时恢复实际滚动位置', () => {
    const scrollTo = vi.fn();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 220, bottom: 264, height: 44 } as DOMRect);
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 638);
    mocks.useClient.mockReturnValue({ room: null } as GameHallClient);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'practice' }));
    vi.stubGlobal('scrollY', 0);
    act(() => { window.history.replaceState(null, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 638, behavior: 'instant' });
    expect(screen.getByRole('button', { name: 'practice' })).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('从大厅入口进入好友房再离开时恢复滚动和原入口焦点', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 842);
    mocks.useClient.mockReturnValue({ room: null } as GameHallClient);
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '创建五子棋房间' }));
    mocks.useClient.mockReturnValue({ room: { roomId: 'one', members: [], mySeat: 0 } } as unknown as GameHallClient);
    rerender(<App />);
    vi.stubGlobal('scrollY', 0);
    mocks.useClient.mockReturnValue({ room: null } as GameHallClient);
    rerender(<App />);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 842, behavior: 'instant' });
    expect(screen.getByRole('button', { name: '创建五子棋房间' })).toHaveFocus();
  });
});
