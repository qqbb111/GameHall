import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { io } from 'socket.io-client';
import type { CommandAck } from '@gamehall/protocol';
import { useGameHallClient } from './gamehall-client';

type Handler = (...args: never[]) => void;
type Ack = (error: Error | null, result?: CommandAck) => void;

const socketMocks = vi.hoisted(() => ({
  sockets: [] as Array<{
    connected: boolean;
    handlers: Map<string, Handler>;
    managerHandlers: Map<string, Handler>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    timedEmits: Array<{ event: string; payload: unknown; ack: Ack }>;
    trigger: (event: string, payload?: unknown) => void;
    io: { on: ReturnType<typeof vi.fn>; open: ReturnType<typeof vi.fn> };
  }>,
}));

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => {
    const handlers = new Map<string, Handler>();
    const managerHandlers = new Map<string, Handler>();
    const timedEmits: Array<{ event: string; payload: unknown; ack: Ack }> = [];
    const socket = {
      connected: false,
      handlers,
      managerHandlers,
      on: vi.fn((event: string, handler: Handler) => {
        handlers.set(event, handler);
        return socket;
      }),
      connect: vi.fn(() => socket),
      disconnect: vi.fn(() => socket),
      timeout: vi.fn(() => ({ emit: vi.fn((event: string, payload: unknown, ack: Ack) => { timedEmits.push({ event, payload, ack }); }) })),
      timedEmits,
      trigger: (event: string, payload?: unknown) => (handlers.get(event) as unknown as ((value?: unknown) => void) | undefined)?.(payload),
      io: {
        on: vi.fn((event: string, handler: Handler) => {
          managerHandlers.set(event, handler);
          return socket.io;
        }),
        open: vi.fn(),
      },
    };
    socketMocks.sockets.push(socket);
    return socket;
  }),
}));

function sessionResponse(reconnectableRoomCode: string | null = null, sessionId = 'session-1', socketProof = 'A'.repeat(43)) {
  return new Response(JSON.stringify({ sessionId, socketProof, reconnectableRoomCode }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function rejectedAck(event: string, code: string): CommandAck {
  return { ok: false, error: { event, code, commandId: null, message: '服务端拒绝请求', retryable: false } };
}

describe('useGameHallClient connection recovery', () => {
  it('WebSocket 受阻后 polling 的早期会话拒绝会有界刷新 proof，旧 Socket 事件不能恢复连接', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(sessionResponse(null, 'session-1', 'A'.repeat(43)))
      .mockResolvedValueOnce(sessionResponse(null, 'session-2', 'B'.repeat(43)))
      .mockResolvedValueOnce(sessionResponse(null, 'session-3', 'C'.repeat(43)))
      .mockResolvedValueOnce(sessionResponse(null, 'session-4', 'D'.repeat(43)));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const engineError = () => Object.assign(new Error('xhr poll error'), {
      description: 403, context: { responseText: '{"code":"SESSION_REQUIRED"}' },
    });
    act(() => socketMocks.sockets[0]!.trigger('connect_error', engineError()));
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(2));
    expect(vi.mocked(io).mock.calls[1]?.[0]).toMatchObject({ auth: { socketProof: 'B'.repeat(43) },
      transportOptions: { polling: { extraHeaders: { 'x-gamehall-socket-proof': 'B'.repeat(43) } } } });
    expect(socketMocks.sockets[0]!.disconnect).toHaveBeenCalled();
    act(() => socketMocks.sockets[0]!.trigger('connect'));
    expect(result.current.connection).not.toBe('online');
    act(() => socketMocks.sockets[1]!.trigger('connect_error', engineError()));
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(3));
    act(() => socketMocks.sockets[2]!.trigger('connect_error', engineError()));
    expect(result.current.error?.code).toBe('SESSION_REQUIRED');
    expect(socketMocks.sockets[2]!.disconnect).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    act(() => result.current.reconnect());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  });

  it('引擎层 Origin 和限流错误不刷新会话；429 会话接口也停止自动重试', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse()));
    const first = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    act(() => socketMocks.sockets[0]!.trigger('connect_error', Object.assign(new Error('xhr poll error'), {
      description: 403, context: { responseText: '{"code":"ORIGIN_NOT_ALLOWED"}' },
    })));
    expect(first.result.current.error?.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    first.unmount();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })));
    const second = renderHook(() => useGameHallClient());
    await waitFor(() => expect(second.result.current.error?.code).toBe('RATE_LIMITED'));
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it('会话接口缺少有效 proof 时不创建 Socket', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse(null, 'session-1', `${'A'.repeat(43)}\n`)));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(result.current.error?.code).toBe('SESSION_FAILED'));
    expect(io).not.toHaveBeenCalled();
  });
  it('重开清除旧对局并拒绝上一局的延迟房间和游戏快照', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const deliver = (event: string, payload: unknown) => act(() => { (socketMocks.sockets[0]!.handlers.get(event) as unknown as (value: unknown) => void)(payload); });
    const room = { roomId: 'room', code: 'ABC234', gameId: 'splendor', version: 10, status: 'finished', members: [] };
    const game = { roomId: 'room', gameId: 'splendor', version: 10, status: 'finished', view: { phase: 'finished' } };
    deliver('room:snapshot', room); deliver('game:snapshot', game);
    expect(result.current.game?.version).toBe(10);
    deliver('room:snapshot', { ...room, version: 11, status: 'waiting' });
    expect(result.current.game).toBeNull();
    deliver('game:snapshot', game); deliver('presence:update', room);
    expect(result.current.game).toBeNull(); expect(result.current.room?.status).toBe('waiting');
    deliver('room:snapshot', { ...room, version: 14, status: 'active' });
    deliver('game:snapshot', { ...game, version: 14, status: 'active', view: { phase: 'action' } });
    deliver('game:snapshot', game);
    expect(result.current.game?.version).toBe(14);
  });

  it('返回等待房只发送一次版本化命令，清除牌局历史但保留房间和消息', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const room = { roomId: 'room', code: 'ABC234', gameId: 'texas-holdem', version: 10, status: 'active', mySeat: 0, members: [] };
    const game = { roomId: 'room', gameId: 'texas-holdem', version: 10, status: 'active', view: { phase: 'preflop' } };
    const message = { roomId: 'room', messageId: 'msg', seat: 1, content: '下一局继续' };
    act(() => {
      socket.connected = true;
      socket.trigger('connect');
      socket.trigger('room:snapshot', room);
      socket.trigger('game:snapshot', game);
      socket.trigger('room:message:history', { roomId: 'room', messages: [message] });
    });
    expect(result.current.game).toEqual(game);
    expect(result.current.pokerSnapshots).toHaveLength(1);
    let pending!: Promise<CommandAck>;
    act(() => { pending = result.current.returnToWaiting(); });
    await act(async () => {
      await expect(result.current.returnToWaiting()).resolves.toMatchObject({ ok: false, error: { code: 'ROOM_TRANSITION_PENDING' } });
      expect(socket.timedEmits).toHaveLength(1);
      expect(socket.timedEmits[0]).toMatchObject({ event: 'room:return-to-waiting', payload: {
        roomId: 'room', commandId: expect.any(String), expectedVersion: 10,
      } });
      socket.trigger('room:snapshot', { ...room, status: 'waiting', version: 11 });
      socket.trigger('game:snapshot', game);
      socket.timedEmits[0]!.ack(null, { ok: true, roomId: 'room', version: 11 });
      await expect(pending).resolves.toMatchObject({ ok: true });
    });
    expect(result.current).toMatchObject({ room: { roomId: 'room', code: 'ABC234', status: 'waiting' }, game: null,
      messages: [message], pokerSnapshots: [], error: null });
  });

  it('断线造成返回请求超时时保留房间，重连同步后允许重新发起', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const room = { roomId: 'room', code: 'ABC234', gameId: 'gomoku', version: 3, status: 'paused' };
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', room); });
    await act(async () => {
      const pending = result.current.returnToWaiting();
      socket.connected = false;
      socket.trigger('disconnect');
      socket.timedEmits[0]!.ack(new Error('disconnected'));
      await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'ACK_TIMEOUT' } });
    });
    expect(result.current.room).toEqual(room);
    expect(socket.timedEmits.map(({ event }) => event)).toEqual(['room:return-to-waiting']);
    act(() => { socket.connected = true; socket.trigger('connect'); });
    expect(socket.timedEmits[1]?.event).toBe('room:sync');
    act(() => {
      socket.trigger('room:snapshot', { ...room, version: 4 });
      socket.timedEmits[1]!.ack(null, { ok: true, version: 4 });
    });
    await act(async () => {
      const pending = result.current.returnToWaiting();
      expect(socket.timedEmits[2]).toMatchObject({ event: 'room:return-to-waiting', payload: { expectedVersion: 4 } });
      socket.timedEmits[2]!.ack(null, rejectedAck('room:return-to-waiting', 'VERSION_CONFLICT'));
      await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    });
    expect(result.current.room).toMatchObject({ roomId: 'room', version: 4 });
  });

  it('通过最新练习标记核对丢失的进入确认，并用新版本退出练习', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const room = { roomId: 'room', code: 'ABC234', gameId: 'twenty-four', version: 2, status: 'waiting', mySeat: 0, practiceSeat: null };
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', room); });
    let entering!: Promise<CommandAck>;
    act(() => { entering = result.current.setRoomPractice('enter'); });
    expect(socket.timedEmits[0]).toMatchObject({ event: 'room:practice', payload: { roomId: 'room', action: 'enter', expectedVersion: 2 } });
    act(() => socket.timedEmits[0]!.ack(new Error('timeout')));
    await waitFor(() => expect(socket.timedEmits[1]?.event).toBe('room:sync'));
    await act(async () => {
      socket.trigger('room:snapshot', { ...room, practiceSeat: 0, version: 3 });
      socket.timedEmits[1]!.ack(null, { ok: true, version: 3 });
      await expect(entering).resolves.toMatchObject({ ok: true, roomId: 'room', version: 3 });
    });
    await act(async () => {
      const exiting = result.current.setRoomPractice('exit');
      expect(socket.timedEmits[2]).toMatchObject({ event: 'room:practice', payload: { roomId: 'room', action: 'exit', expectedVersion: 3 } });
      socket.trigger('room:snapshot', { ...room, version: 4 });
      socket.timedEmits[2]!.ack(null, { ok: true, version: 4 });
      await expect(exiting).resolves.toMatchObject({ ok: true });
    });
    expect(result.current.room).toMatchObject({ roomId: 'room', practiceSeat: null });
  });
  beforeEach(() => {
    socketMocks.sockets.length = 0;
    vi.mocked(io).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('建房成功的频率提醒仅在对应的等待房显示三秒，不触发错误或重复建房', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse()));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    socket.connected = true;
    act(() => socket.trigger('connect'));
    vi.useFakeTimers();
    await act(async () => {
      const pending = result.current.createRoom('小松', 'texas-holdem');
      socket.timedEmits[0]!.ack(null, { ok: true, roomId: 'new', warning: 'FREQUENT_ROOM_CREATION' });
      expect(await pending).toMatchObject({ ok: true });
    });
    expect(result.current.creationNotice).toBeUndefined();
    act(() => socket.trigger('room:snapshot', { roomId: 'new', code: 'ABC234', status: 'waiting', version: 0 }));
    expect(result.current.creationNotice).toBe('短时间内已多次建房');
    expect(result.current.error).toBeNull();
    act(() => vi.advanceTimersByTime(3_000));
    expect(result.current.creationNotice).toBeUndefined();
    expect(result.current.room?.roomId).toBe('new');
    expect(socket.timedEmits.map(item => item.event)).toEqual(['room:create']);
  });

  it('首次会话失败后，手动重连会重新获取会话并创建 Socket', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('server not ready'))
      .mockResolvedValueOnce(sessionResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGameHallClient());

    await waitFor(() => expect(result.current.connection).toBe('offline'));
    act(() => result.current.reconnect());
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1));

    act(() => socketMocks.sockets[0]?.trigger('connect'));
    expect(result.current.connection).toBe('online');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('没有安全随机源时好友命令明确失败，游戏动作不遗留进行中锁', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    vi.stubGlobal('crypto', {});
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => { socket.connected = true; socket.trigger('connect'); });
    let create!: Promise<CommandAck>;
    act(() => { create = result.current.createRoom('棋手', 'connect-four'); });
    expect(await create).toMatchObject({ ok: false, error: { code: 'SECURE_RANDOM_UNAVAILABLE' } });
    expect(socket.timedEmits).toHaveLength(0);
    act(() => socket.trigger('room:snapshot', { roomId: 'room', code: 'ABC234', gameId: 'connect-four', version: 1, status: 'active', members: [] }));
    let first!: Promise<CommandAck>, second!: Promise<CommandAck>;
    act(() => { first = result.current.submitGameAction({ type: 'drop', col: 0 }); });
    act(() => { second = result.current.submitGameAction({ type: 'drop', col: 1 }); });
    expect(await first).toMatchObject({ ok: false, error: { code: 'SECURE_RANDOM_UNAVAILABLE' } });
    expect(await second).toMatchObject({ ok: false, error: { code: 'SECURE_RANDOM_UNAVAILABLE' } });
    expect(result.current.error?.message).toMatch(/安全操作编号/);
    expect(socket.timedEmits).toHaveLength(0);
  });

  it('自动退避后可在服务恢复时建立连接', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('server not ready'))
      .mockResolvedValueOnce(sessionResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGameHallClient());

    await act(async () => Promise.resolve());
    expect(result.current.connection).toBe('offline');
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(io).toHaveBeenCalledTimes(1);
    act(() => socketMocks.sockets[0]?.trigger('connect'));
    expect(result.current.connection).toBe('online');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('并发重连复用同一个会话请求，不会创建多个 Socket', async () => {
    let resolveSession!: (response: Response) => void;
    const fetchMock = vi.fn().mockReturnValue(new Promise<Response>((resolve) => { resolveSession = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGameHallClient());

    act(() => {
      result.current.reconnect();
      result.current.reconnect();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => resolveSession(sessionResponse()));
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1));
  });

  it('卸载时清理自动重试计时器和已创建的 Socket', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('server not ready'));
    vi.stubGlobal('fetch', fetchMock);
    const first = renderHook(() => useGameHallClient());
    await act(async () => Promise.resolve());
    expect(vi.getTimerCount()).toBe(1);
    first.unmount();
    expect(vi.getTimerCount()).toBe(0);

    vi.useRealTimers();
    fetchMock.mockResolvedValueOnce(sessionResponse());
    const second = renderHook(() => useGameHallClient());
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1));
    second.unmount();
    expect(socketMocks.sockets[0]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it('只接受当前房间的快照与消息，离房后旧快照不能复活', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const firstRoom = { roomId: 'old', code: 'ABC234', gameId: 'gomoku', version: 1, status: 'finished', members: [] };
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', firstRoom); });
    expect(result.current.room?.roomId).toBe('old');
    act(() => socket.trigger('room:message:history', { roomId: 'old', messages: [{ roomId: 'old', messageId: 'first', content: '旧消息' }] }));
    expect(result.current.messages).toHaveLength(1);

    let create!: Promise<unknown>;
    act(() => { create = result.current.createRoom('棋手', 'gomoku'); });
    const createEmit = socket.timedEmits.find((item) => item.event === 'room:create')!;
    act(() => {
      socket.trigger('room:snapshot', { ...firstRoom, roomId: 'new', code: 'XYZ789', status: 'waiting' });
      createEmit.ack(null, { ok: true, roomId: 'new', code: 'XYZ789' });
    });
    await act(async () => { await create; });
    expect(result.current.room?.roomId).toBe('new');
    act(() => {
      socket.trigger('room:snapshot', { ...firstRoom, version: 99 });
      socket.trigger('room:message:history', { roomId: 'old', messages: [{ roomId: 'old', messageId: 'late' }] });
      socket.trigger('room:message', { roomId: 'old', messageId: 'late', content: '迟到' });
      socket.trigger('command:error', { event: 'room:closed', roomId: 'old', commandId: null, code: 'room_closed', message: '旧房间关闭', retryable: false });
    });
    expect(result.current.room?.roomId).toBe('new');
    expect(result.current.messages).toHaveLength(0);

    let leave!: Promise<unknown>;
    act(() => { leave = result.current.leaveRoom(); });
    act(() => socket.timedEmits.find((item) => item.event === 'room:leave')!.ack(null, { ok: true }));
    await act(async () => { await leave; });
    act(() => socket.trigger('room:snapshot', { ...firstRoom, roomId: 'new', code: 'XYZ789', version: 2 }));
    expect(result.current.room).toBeNull();
  });

  it.each([
    ['room:leave', null], ['room:leave', 'ROOM_NOT_FOUND'], ['room:leave', 'NOT_A_MEMBER'],
    ['room:sync', 'ROOM_NOT_FOUND'], ['room:sync', 'NOT_A_MEMBER'], ['room:closed', 'room_closed'],
  ] as const)('%s %s 清理房间及对局状态，并拒绝旧房的后续消息和操作回执', async (event, code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const room = { roomId: 'old', code: 'ABC234', gameId: 'texas-holdem', status: 'active', version: 3, mySeat: 0 };
    const game = { roomId: room.roomId, gameId: room.gameId, version: room.version, view: {} };
    const message = { roomId: room.roomId, messageId: 'latest', seat: 1, content: '准备好了' };
    act(() => {
      socket.connected = true;
      socket.trigger('connect');
      socket.trigger('room:snapshot', room);
      socket.trigger('game:snapshot', game);
      socket.trigger('room:message', message);
    });
    expect(result.current).toMatchObject({ room, game, messages: [message], messageToasts: [message],
      pokerSnapshots: [{ version: 3, view: {} }], session: { reconnectableRoomCode: room.code } });

    let ready!: Promise<CommandAck>;
    let join!: Promise<CommandAck>;
    act(() => {
      ready = result.current.setReady(true);
      join = result.current.joinRoom('棋手', 'NEW222');
    });
    const emitted = (name: string) => socket.timedEmits.find((item) => item.event === name)!;
    if (event === 'room:leave') {
      let leave!: Promise<CommandAck>;
      act(() => { leave = result.current.leaveRoom(); });
      await act(async () => {
        emitted(event).ack(null, code ? rejectedAck(event, code) : { ok: true });
        expect(await leave).toEqual({ ok: true });
      });
      expect(result.current.error).toBeNull();
    } else {
      await act(async () => {
        if (event === 'room:sync') {
          window.dispatchEvent(new Event('online'));
          emitted(event).ack(null, rejectedAck(event, code));
        } else {
          socket.trigger('command:error', { event, code, roomId: room.roomId, commandId: null, message: '房间已经关闭', retryable: false });
        }
      });
      expect(result.current.error).toMatchObject({ event: 'room:closed', roomId: room.roomId, retryable: false });
    }
    expect(result.current).toMatchObject({ room: null, game: null, messages: [], messageToasts: [], pokerSnapshots: [],
      session: { reconnectableRoomCode: null } });
    const exitError = result.current.error;
    await act(async () => {
      emitted('room:ready').ack(null, rejectedAck('room:ready', 'VERSION_CONFLICT'));
      emitted('room:join').ack(null, { ok: true, roomId: 'new', code: 'NEW222' });
      socket.trigger('room:snapshot', { ...room, roomId: 'new', code: 'NEW222' });
      socket.trigger('room:snapshot', room);
      socket.trigger('presence:update', room);
      socket.trigger('game:snapshot', game);
      socket.trigger('room:message:history', { roomId: room.roomId, messages: [message] });
      socket.trigger('room:message', message);
      await expect(ready).resolves.toMatchObject({ ok: false, error: { code: 'STALE_OPERATION' } });
      await expect(join).resolves.toMatchObject({ ok: false, error: { code: 'STALE_OPERATION' } });
    });
    expect(result.current).toMatchObject({ room: null, game: null, messages: [], messageToasts: [], pokerSnapshots: [], error: exitError });
  });

  it.each([
    ['room:leave', 'WAITING_ROOM_CHANGED'], ['room:leave', 'ACK_TIMEOUT'], ['room:leave', 'OFFLINE'],
    ['room:leave', 'RATE_LIMITED'], ['room:sync', 'RATE_LIMITED'], ['room:sync', 'ACK_TIMEOUT'],
  ] as const)('%s %s 保留当前房间和原错误', async (event, code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const room = { roomId: 'room', code: 'ABC234', status: 'waiting', version: 3 };
    act(() => {
      socket.connected = true;
      socket.trigger('connect');
      socket.trigger('room:snapshot', room);
    });
    await act(async () => {
      if (code === 'OFFLINE') socket.connected = false;
      const leave = event === 'room:leave' ? result.current.leaveRoom(room.version) : null;
      if (!leave) window.dispatchEvent(new Event('online'));
      if (code === 'OFFLINE') expect(socket.timedEmits).toHaveLength(0);
      else {
        const emit = socket.timedEmits.find((item) => item.event === event)!;
        if (leave) expect(emit.payload).toMatchObject({ waitingVersion: room.version });
        if (code === 'ACK_TIMEOUT') emit.ack(new Error('timeout'));
        else emit.ack(null, rejectedAck(event, code));
      }
      if (leave) await expect(leave).resolves.toMatchObject({ ok: false, error: { code } });
    });
    expect(result.current).toMatchObject({ room, error: { event, code }, session: { reconnectableRoomCode: room.code } });
  });

  it.each(['room:leave', 'room:sync'] as const)('%s 的旧失效回执无法清除同一房间 ID 的新成员状态', async (event) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const firstRoom = { roomId: 'room', code: 'ABC234', status: 'waiting', version: 3 };
    act(() => {
      socket.connected = true;
      socket.trigger('connect');
      socket.trigger('room:snapshot', firstRoom);
    });
    let leave: Promise<CommandAck> | undefined;
    act(() => {
      if (event === 'room:leave') leave = result.current.leaveRoom();
      else window.dispatchEvent(new Event('online'));
    });
    const previous = socket.timedEmits.find((item) => item.event === event)!;
    const currentRoom = { ...firstRoom, version: 5 };
    for (const room of [{ ...firstRoom, roomId: 'other', code: 'NEW222' }, currentRoom]) {
      await act(async () => {
        const join = result.current.joinRoom('棋手', room.code);
        socket.trigger('room:snapshot', room);
        socket.timedEmits.at(-1)!.ack(null, { ok: true, roomId: room.roomId });
        await expect(join).resolves.toMatchObject({ ok: true });
      });
    }
    await act(async () => {
      previous.ack(null, rejectedAck(event, 'NOT_A_MEMBER'));
      if (leave) await expect(leave).resolves.toMatchObject({ ok: false, error: { code: 'STALE_OPERATION' } });
    });
    expect(result.current.room).toEqual(currentRoom);
    expect(result.current.error).toBeNull();
  });

  it.each(['gomoku', 'texas-holdem', 'reversi'] as const)('%s 实时预览只消费当前房间对方的新消息，按各自的到期时间移除', async (gameId) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    const message = { roomId: 'room', messageId: 'new', seat: 1, content: '新消息' };
    const second = { ...message, messageId: 'voice', content: '', voice: { durationMs: 1500 } };
    vi.useFakeTimers();
    try {
      act(() => {
        socket.trigger('room:snapshot', { roomId: 'room', code: 'ABC234', gameId, status: gameId === 'texas-holdem' ? 'waiting' : 'active', mySeat: 0, version: 2 });
        socket.trigger('room:message:history', { roomId: 'room', messages: [{ ...message, messageId: 'history' }] });
        socket.trigger('room:message', { ...message, messageId: 'history' });
        socket.trigger('room:message', { ...message, messageId: 'mine', seat: 0 });
        socket.trigger('room:message', { ...message, messageId: 'other', roomId: 'other' });
        socket.trigger('room:message', message);
        socket.trigger('room:message', { ...message });
      });
      expect(result.current.messageToasts).toEqual([message]);
      act(() => { vi.advanceTimersByTime(2_000); socket.trigger('room:message', second); });
      expect(result.current.messageToasts).toEqual([second, message]);
      act(() => { vi.advanceTimersByTime(3_000); });
      expect(result.current.messageToasts).toEqual([second]);
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(result.current.messageToasts).toEqual([]);
      expect(result.current.messages.map(item => item.messageId)).toEqual(['history', 'mine', 'new', 'voice']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('会话过期后重建 Socket 并忽略旧 Socket 的迟到事件', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(sessionResponse('ABC234'))
      .mockResolvedValueOnce(sessionResponse(null, 'session-2'));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const oldSocket = socketMocks.sockets[0]!;
    act(() => oldSocket.trigger('room:snapshot', { roomId: 'old', code: 'ABC234', version: 1, status: 'waiting' }));
    expect(result.current.room?.roomId).toBe('old');
    act(() => oldSocket.trigger('connect_error', new Error('SESSION_REQUIRED')));
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(2));
    expect(oldSocket.disconnect).toHaveBeenCalled();
    expect(result.current.room).toBeNull();
    act(() => oldSocket.trigger('room:snapshot', { roomId: 'old', code: 'ABC234', version: 20, status: 'active' }));
    expect(result.current.room).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.mocked(io).mock.calls[0]?.[0]).toMatchObject({ tryAllTransports: true, timeout: 7_000 });
    expect(vi.mocked(io).mock.calls[0]?.[0]).toMatchObject({ auth: { socketProof: 'A'.repeat(43) },
      transportOptions: { polling: { extraHeaders: { 'x-gamehall-socket-proof': 'A'.repeat(43) } } } });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });

  it.each([
    ['room:create', true], ['room:create', false], ['room:join', true], ['room:join', false],
  ] as const)('%s 的旧会话 ACK (%s) 不能污染新会话，最新入房仍成功', async (event, oldSucceeded) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(sessionResponse())
      .mockResolvedValueOnce(sessionResponse(null, 'session-2')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const oldSocket = socketMocks.sockets[0]!;
    act(() => { oldSocket.connected = true; oldSocket.trigger('connect'); });
    const enter = (code: string) => event === 'room:create'
      ? result.current.createRoom('棋手', 'connect-four') : result.current.joinRoom('棋手', code);
    let oldCommand!: Promise<CommandAck>;
    act(() => { oldCommand = enter('OLD111'); });
    const oldEmit = oldSocket.timedEmits.find((item) => item.event === event)!;
    await act(async () => { await Promise.resolve(); });
    act(() => oldSocket.trigger('connect_error', new Error('SESSION_REQUIRED')));
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(2));
    const newSocket = socketMocks.sockets[1]!;
    act(() => { newSocket.connected = true; newSocket.trigger('connect'); });
    act(() => oldEmit.ack(null, oldSucceeded ? { ok: true, roomId: 'old-room', code: 'OLD111' }
      : { ok: false, error: { event, commandId: 'old-command', code: 'NOT_A_MEMBER', message: '旧会话失败', retryable: false } }));
    await act(async () => { await oldCommand; });
    expect(result.current.error).toBeNull();
    act(() => newSocket.trigger('room:snapshot', { roomId: 'old-room', code: 'OLD111', version: 1, status: 'waiting' }));
    expect(result.current.room).toBeNull();

    let currentCommand!: Promise<CommandAck>;
    act(() => { currentCommand = enter('NEW222'); });
    const latestEmit = newSocket.timedEmits.find((item) => item.event === event)!;
    act(() => {
      newSocket.trigger('room:snapshot', { roomId: 'new-room', code: 'NEW222', version: 1, status: 'waiting' });
      latestEmit.ack(null, { ok: true, roomId: 'new-room', code: 'NEW222' });
    });
    await act(async () => { expect(await currentCommand).toMatchObject({ ok: true }); });
    expect(result.current.room?.roomId).toBe('new-room');
    expect(result.current.error).toBeNull();
  });

  it('旧准备与消息 ACK 在切房后不得覆盖新房状态', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', { roomId: 'old', code: 'ABC234', version: 1, status: 'waiting' }); });
    let ready!: Promise<CommandAck>;
    let message!: Promise<CommandAck>;
    act(() => { ready = result.current.setReady(true); message = result.current.sendMessage('今晚来一局'); });
    let create!: Promise<CommandAck>;
    act(() => { create = result.current.createRoom('棋手', 'connect-four'); });
    const emitted = (event: string) => socket.timedEmits.find((item) => item.event === event)!;
    act(() => {
      socket.trigger('room:snapshot', { roomId: 'new', code: 'XYZ789', version: 1, status: 'waiting' });
      emitted('room:create').ack(null, { ok: true, roomId: 'new', code: 'XYZ789' });
    });
    await act(async () => { await create; });
    let currentReady!: Promise<CommandAck>;
    act(() => { currentReady = result.current.setReady(true); });
    act(() => socket.timedEmits.filter((item) => item.event === 'room:ready')[1]!.ack(null,
      { ok: false, error: { event: 'room:ready', commandId: 'new-ready', code: 'CURRENT_ERROR', message: '当前房间提醒', retryable: false } }));
    await act(async () => { await currentReady; });
    act(() => {
      emitted('room:message:send').ack(null, { ok: true });
      emitted('room:ready').ack(null, { ok: false, error: { event: 'room:ready', commandId: 'old-ready', code: 'VERSION_CONFLICT', message: '旧准备失败', retryable: false } });
    });
    await act(async () => { await Promise.all([ready, message]); });
    expect(result.current.room?.roomId).toBe('new');
    expect(result.current.error?.code).toBe('CURRENT_ERROR');
  });

  it('同一会话新的入房意图优先于先前创建房间的迟到成功 ACK', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse()));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => { socket.connected = true; socket.trigger('connect'); });
    let oldCreate!: Promise<CommandAck>;
    let newJoin!: Promise<CommandAck>;
    act(() => { oldCreate = result.current.createRoom('棋手', 'connect-four'); });
    act(() => { newJoin = result.current.joinRoom('棋手', 'NEW222'); });
    act(() => socket.timedEmits.find((item) => item.event === 'room:create')!.ack(null, { ok: true, roomId: 'old-room', code: 'OLD111' }));
    await act(async () => { expect(await oldCreate).toMatchObject({ ok: false, error: { code: 'STALE_OPERATION' } }); });
    act(() => {
      socket.trigger('room:snapshot', { roomId: 'new-room', code: 'NEW222', version: 1, status: 'waiting' });
      socket.timedEmits.find((item) => item.event === 'room:join')!.ack(null, { ok: true, roomId: 'new-room', code: 'NEW222' });
    });
    await act(async () => { expect(await newJoin).toMatchObject({ ok: true }); });
    expect(result.current.room?.roomId).toBe('new-room');
    expect(result.current.error).toBeNull();
  });

  it('连接被服务端拒绝后，页面唤醒不自动重试，手动重连仍可用', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse()));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => socket.trigger('connect_error', new Error('ORIGIN_NOT_ALLOWED')));
    expect(result.current.error?.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    act(() => window.dispatchEvent(new Event('online')));
    expect(socket.connect).not.toHaveBeenCalled();
    act(() => result.current.reconnect());
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('动作 ACK 丢失后用相同 actionId 重发，并在权威同步前拦截下一步', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', { roomId: 'room', code: 'ABC234', version: 5, status: 'active' }); });
    let first!: Promise<unknown>;
    act(() => { first = result.current.submitGameAction({ type: 'drop', col: 0 }); });
    const moves = () => socket.timedEmits.filter((item) => item.event === 'game:action');
    expect(moves()).toHaveLength(1);
    expect(await result.current.submitGameAction({ type: 'drop', col: 1 })).toMatchObject({ ok: false, error: { code: 'ACTION_IN_FLIGHT' } });
    expect(moves()).toHaveLength(1);
    act(() => moves()[0]!.ack(new Error('timeout')));
    await waitFor(() => expect(moves()).toHaveLength(2));
    expect((moves()[1]!.payload as { actionId: string }).actionId).toBe((moves()[0]!.payload as { actionId: string }).actionId);
    act(() => moves()[1]!.ack(new Error('timeout')));
    await waitFor(() => expect(socket.timedEmits.some((item) => item.event === 'room:sync')).toBe(true));
    const blocked = await result.current.submitGameAction({ type: 'drop', col: 1 });
    expect(blocked).toMatchObject({ ok: false, error: { code: 'ACTION_PENDING_SYNC' } });
    expect(moves()).toHaveLength(2);
    act(() => socket.timedEmits.find((item) => item.event === 'room:sync')!.ack(null, { ok: true, version: 6 }));
    await act(async () => { await first; });
    let next!: Promise<unknown>;
    act(() => { next = result.current.submitGameAction({ type: 'drop', col: 1 }); });
    expect(moves()).toHaveLength(3);
    act(() => moves()[2]!.ack(null, { ok: true, version: 7 }));
    await act(async () => { await next; });
  });

  it.each(['room:leave', 'room:sync'] as const)('旧动作未确认时由 %s 清理失效房间，进入新房后可以继续行动', async (event) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sessionResponse('ABC234')));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const socket = socketMocks.sockets[0]!;
    act(() => { socket.connected = true; socket.trigger('connect'); socket.trigger('room:snapshot', { roomId: 'old', code: 'ABC234', version: 5, status: 'active' }); });
    let oldAction!: Promise<unknown>;
    act(() => { oldAction = result.current.submitGameAction({ type: 'drop', col: 0 }); });
    const emits = (event: string) => socket.timedEmits.filter((item) => item.event === event);
    act(() => emits('game:action')[0]!.ack(new Error('timeout')));
    await waitFor(() => expect(emits('game:action')).toHaveLength(2));
    act(() => emits('game:action')[1]!.ack(new Error('timeout')));
    await waitFor(() => expect(emits('room:sync')).toHaveLength(1));

    await act(async () => {
      if (event === 'room:leave') {
        const leave = result.current.leaveRoom();
        emits(event)[0]!.ack(null, rejectedAck(event, 'NOT_A_MEMBER'));
        await expect(leave).resolves.toEqual({ ok: true });
      } else {
        emits(event)[0]!.ack(null, rejectedAck(event, 'ROOM_NOT_FOUND'));
        await expect(oldAction).resolves.toMatchObject({ ok: false, error: { code: 'STALE_OPERATION' } });
      }
    });
    expect(result.current.room).toBeNull();
    if (event === 'room:sync') expect(result.current.error).toMatchObject({ event: 'room:closed', code: 'ROOM_NOT_FOUND' });
    let create!: Promise<unknown>;
    act(() => { create = result.current.createRoom('棋手', 'connect-four'); });
    act(() => {
      socket.trigger('room:snapshot', { roomId: 'new', code: 'XYZ789', version: 1, status: 'active' });
      emits('room:create')[0]!.ack(null, { ok: true, roomId: 'new', code: 'XYZ789' });
      if (event === 'room:leave') emits('room:sync')[0]!.ack(null, rejectedAck('room:sync', 'ROOM_NOT_FOUND'));
      socket.trigger('command:error', { event: 'game:action', commandId: (emits('game:action')[0]!.payload as { actionId: string }).actionId, code: 'VERSION_CONFLICT', message: '旧房间错误', retryable: true });
      socket.trigger('command:error', { event: 'room:sync', commandId: null, code: 'NOT_A_MEMBER', message: '旧房间同步错误', retryable: false });
    });
    await act(async () => { await Promise.all([create, oldAction]); });
    expect(result.current.room?.roomId).toBe('new');
    expect(result.current.error).toBeNull();
    let newAction!: Promise<unknown>;
    act(() => { newAction = result.current.submitGameAction({ type: 'drop', col: 2 }); });
    expect(emits('game:action')).toHaveLength(3);
    act(() => emits('game:action')[2]!.ack(null, { ok: true, version: 2 }));
    await act(async () => { await newAction; });
  });

  it('连接切换后先用原 actionId 核对，再解除未确认动作锁', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(sessionResponse('ABC234'))));
    const { result } = renderHook(() => useGameHallClient());
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(1));
    const oldSocket = socketMocks.sockets[0]!;
    act(() => { oldSocket.connected = true; oldSocket.trigger('connect'); oldSocket.trigger('room:snapshot', { roomId: 'room', code: 'ABC234', version: 5, status: 'active' }); });
    let action!: Promise<unknown>;
    act(() => { action = result.current.submitGameAction({ type: 'drop', col: 0 }); });
    const original = oldSocket.timedEmits.find((item) => item.event === 'game:action')!;
    await act(async () => { await Promise.resolve(); });
    act(() => oldSocket.trigger('connect_error', new Error('SESSION_REQUIRED')));
    await waitFor(() => expect(socketMocks.sockets).toHaveLength(2));
    const newSocket = socketMocks.sockets[1]!;
    act(() => original.ack(new Error('old connection gone')));
    await act(async () => { await action; });
    act(() => { newSocket.connected = true; newSocket.trigger('connect'); });
    await waitFor(() => expect(newSocket.timedEmits.some((item) => item.event === 'game:action')).toBe(true));
    const replay = newSocket.timedEmits.find((item) => item.event === 'game:action')!;
    expect((replay.payload as { actionId: string }).actionId).toBe((original.payload as { actionId: string }).actionId);
    expect(await result.current.submitGameAction({ type: 'drop', col: 1 })).toMatchObject({ ok: false, error: { code: 'ACTION_PENDING_SYNC' } });
    act(() => replay.ack(null, { ok: true, version: 6 }));
    await waitFor(() => expect(newSocket.timedEmits.some((item) => item.event === 'room:sync')).toBe(true));
    act(() => newSocket.timedEmits.find((item) => item.event === 'room:sync')!.ack(null, { ok: true, version: 6 }));
    await waitFor(() => expect(result.current.error?.code).not.toBe('ACTION_PENDING_SYNC'));
  });
});
