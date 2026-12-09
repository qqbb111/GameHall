import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { SoloAction } from '@gamehall/game-core';
import type { GameId } from '@gamehall/protocol';
import { BoardBotEvaluator } from '../../src/board-bot-evaluator';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import { TEST_ORIGIN, createPeer, createRoom, gameAction, joinRoom, leaveRoom, reconnectPeer, rematch, sendMessage,
  setReady, startTwoPlayerRoom, waitFor, type TestPeer } from '../helpers';

const servers: RunningGameHallServer[] = [];
const peers: TestPeer[] = [];
const directories: string[] = [];

async function start(databasePath = ':memory:') {
  const server = await createGameHallServer({ databasePath, host: '127.0.0.1', port: 0, isTest: true,
    isProduction: false, publicOrigin: TEST_ORIGIN, allowedOrigins: new Set([TEST_ORIGIN]) }).start();
  servers.push(server);
  return server;
}

async function peer(server: RunningGameHallServer, cookie?: string) {
  const client = await createPeer(server.url, cookie);
  peers.push(client);
  return client;
}

async function waiting(server: RunningGameHallServer, gameId: GameId) {
  const host = await peer(server);
  const created = await createRoom(host, '房主', gameId);
  if (!created.ok || !created.roomId || !created.code) throw new Error('room creation failed');
  return { host, roomId: created.roomId, code: created.code };
}

function currentCommand(client: TestPeer) {
  if (!client.room) throw new Error('missing room snapshot');
  return { commandId: randomUUID(), roomId: client.room.roomId, expectedVersion: client.room.version };
}

function trackRoundEnd(server: RunningGameHallServer) {
  server.database.raw.exec(`
    CREATE TEMP TABLE observed_results (room_id TEXT, state_json TEXT) STRICT;
    CREATE TEMP TRIGGER observe_room_mode_round_end AFTER UPDATE OF status ON rooms
    WHEN OLD.status IN ('active','paused') AND NEW.status='finished'
    BEGIN INSERT INTO observed_results VALUES(NEW.id,NEW.state_json); END;
  `);
  return (roomId: string) => (server.database.raw.prepare('SELECT state_json FROM observed_results WHERE room_id=?').all(roomId) as { state_json: string }[])
    .map(({ state_json }) => JSON.parse(state_json) as unknown);
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const client of peers.splice(0)) client.socket.disconnect();
  for (const server of servers.splice(0).reverse()) await server.close();
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});

it('ends a paused round exactly once and brings both members, including the offline member, back to the same waiting room', async () => {
  const server = await start();
  const { host, guest, roomId } = await startTwoPlayerRoom(server.url, 'gomoku');
  peers.push(host, guest);
  const code = host.room!.code;
  const beforePause = currentCommand(host);
  const results = trackRoundEnd(server);
  expect(await sendMessage(guest, roomId, '下一局继续')).toMatchObject({ ok: true });
  guest.socket.disconnect();
  await waitFor(() => host.room?.status === 'paused');
  const command = currentCommand(host);
  expect(await host.socket.emitWithAck('room:return-to-waiting', beforePause)).toMatchObject({ ok: false,
    error: { code: 'VERSION_CONFLICT', currentVersion: command.expectedVersion } });
  const outsider = await peer(server);
  expect(await outsider.socket.emitWithAck('room:return-to-waiting', command)).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
  const applied = await host.socket.emitWithAck('room:return-to-waiting', command);
  expect(applied).toEqual({ ok: true, roomId, code, version: command.expectedVersion + 1 });
  expect(await host.socket.emitWithAck('room:return-to-waiting', command)).toEqual(applied);
  expect(await host.socket.emitWithAck('room:practice', { ...command, action: 'enter' })).toMatchObject({ ok: false, error: { code: 'COMMAND_ID_REUSED' } });
  expect(await host.socket.emitWithAck('room:return-to-waiting', currentCommand(host))).toEqual(applied);
  expect(host.room).toMatchObject({ status: 'waiting', roomId, code, hostSeat: 0, pauseReason: null, restartDeadlineMs: null, practiceSeat: null,
    members: [{ seat: 0, ready: false, rematchReady: false }, { seat: 1, online: false, ready: false, rematchReady: false, disconnectDeadlineMs: null }] });
  expect(results(roomId)).toMatchObject([{ kind: 'gomoku', phase: 'finished', result: { type: 'win', winner: 1, reason: 'leave' } }]);
  expect(server.database.raw.prepare('SELECT state_json, next_round_at_ms, paused_remaining_ms FROM rooms WHERE id=?').get(roomId))
    .toEqual({ state_json: null, next_round_at_ms: null, paused_remaining_ms: null });
  await reconnectPeer(guest);
  await waitFor(() => guest.room?.status === 'waiting' && guest.room.members.every(({ online }) => online));
  expect(guest.room).toMatchObject({ roomId, code, mySeat: 1 });
  await waitFor(() => guest.messages.some(({ content }) => content === '下一局继续'));
  const oldActionVersion = beforePause.expectedVersion;
  expect(await gameAction(guest, roomId, oldActionVersion, { type: 'place', row: 7, col: 7 })).toMatchObject({ ok: false });
  await setReady(guest, roomId);
  expect(guest.room?.status).toBe('waiting');
  await setReady(host, roomId);
  await waitFor(() => guest.room?.status === 'active');
  expect(server.database.raw.prepare('SELECT round_no FROM rooms WHERE id=?').get(roomId)).toEqual({ round_no: 2 });
});

it('lets a guest return from a finished binary game, clearing rematch readiness and keeping the host', async () => {
  const server = await start();
  const { host, guest, roomId } = await startTwoPlayerRoom(server.url, 'connect-four');
  peers.push(host, guest);
  expect(await gameAction(host, roomId, host.room!.version, { type: 'resign' })).toMatchObject({ ok: true });
  expect(await rematch(host, roomId)).toMatchObject({ ok: true });
  await waitFor(() => guest.room?.members[0]?.rematchReady === true);
  const results = trackRoundEnd(server);
  const waitingCommand = currentCommand(guest);
  expect(await guest.socket.emitWithAck('room:return-to-waiting', waitingCommand)).toMatchObject({ ok: true });
  expect(guest.room).toMatchObject({ status: 'waiting', hostSeat: 0, members: [{ rematchReady: false }, { rematchReady: false }] });
  expect(results(roomId)).toEqual([]);
});

it('keeps a finished room intact when a retained member has entered another room', async () => {
  const server = await start();
  const { host, guest, roomId } = await startTwoPlayerRoom(server.url, 'reversi');
  peers.push(host, guest);
  expect(await gameAction(host, roomId, host.room!.version, { type: 'resign' })).toMatchObject({ ok: true });
  await waitFor(() => guest.room?.status === 'finished');
  expect(await createRoom(host, '房主', 'gomoku')).toMatchObject({ ok: true });
  expect(await guest.socket.emitWithAck('room:return-to-waiting', currentCommand(guest))).toMatchObject({ ok: false,
    error: { code: 'MEMBER_IN_ANOTHER_ROOM' } });
  expect(guest.room).toMatchObject({ roomId, status: 'finished', members: [{ seat: 0 }, { seat: 1 }] });
});

it.each(['splendor', 'texas-holdem'] as const)('ends active %s via its abort result and retains the table for a non-host', async (gameId) => {
  const server = await start();
  const { host, roomId, code } = await waiting(server, gameId);
  const first = await peer(server);
  const second = await peer(server);
  for (const [index, client] of [first, second].entries()) {
    expect(await joinRoom(client, `好友${index}`, code)).toMatchObject({ ok: true });
    expect(await setReady(client, roomId)).toMatchObject({ ok: true });
  }
  await waitFor(() => host.room?.members.length === 3 && host.room.members.slice(1).every(({ ready }) => ready));
  if (gameId === 'texas-holdem') {
    expect(await host.socket.emitWithAck('poker:advice:set', { ...currentCommand(host), enabled: true })).toMatchObject({ ok: true });
  }
  const results = trackRoundEnd(server);
  expect(await host.socket.emitWithAck('room:start', currentCommand(host))).toMatchObject({ ok: true });
  await waitFor(() => second.room?.status === 'active');
  expect(await second.socket.emitWithAck('room:practice', { ...currentCommand(second), action: 'exit' })).toMatchObject({ ok: false,
    error: { code: 'ROOM_ALREADY_STARTED' } });
  expect(await second.socket.emitWithAck('room:return-to-waiting', currentCommand(second))).toMatchObject({ ok: true, roomId, code });
  await waitFor(() => [host, first, second].every((client) => client.room?.status === 'waiting'));
  expect(host.room).toMatchObject({ hostSeat: 0, members: [{ seat: 0, ready: false }, { seat: 1, ready: false }, { seat: 2, ready: false }] });
  if (gameId === 'texas-holdem') expect(host.room?.pokerAdviceEnabled).toBe(true);
  expect(results(roomId)).toMatchObject([{ kind: gameId, result: { type: 'aborted', reason: 'leave' } }]);
});

it('allows a friend to replace a board bot only during practice and keeps the friend when practice ends', async () => {
  const server = await start();
  const { host, roomId, code } = await waiting(server, 'connect-four');
  const friend = await peer(server);
  const practice = (action: 'enter' | 'exit') => host.socket.emitWithAck('room:practice', { ...currentCommand(host), action });
  expect(await practice('enter')).toMatchObject({ ok: false, error: { code: 'PRACTICE_UNAVAILABLE' } });
  expect(await host.socket.emitWithAck('room:bot:set', { ...currentCommand(host), seat: 1, level: 'thoughtful' })).toMatchObject({ ok: true });
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
  const entering = { ...currentCommand(host), action: 'enter' } as const;
  const marked = await host.socket.emitWithAck('room:practice', entering);
  expect(marked).toMatchObject({ ok: true });
  expect(await host.socket.emitWithAck('room:practice', entering)).toEqual(marked);
  expect(await host.socket.emitWithAck('room:start', { ...currentCommand(host), boardSetup: { starter: 'human', level: 'thoughtful' } }))
    .toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  expect(await host.socket.emitWithAck('room:bot:set', { ...currentCommand(host), seat: 1, level: null }))
    .toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  expect(await joinRoom(friend, '房主', code)).toMatchObject({ ok: false, error: { code: 'NICKNAME_TAKEN' } });
  expect(host.room?.boardBotSeats).toEqual([{ seat: 1, level: 'thoughtful' }]);
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: true });
  await waitFor(() => host.room?.members.length === 2);
  expect(friend.room).toMatchObject({ roomId, mySeat: 1, practiceSeat: 0, boardBotSeats: [] });
  expect(await friend.socket.emitWithAck('room:practice', { ...currentCommand(friend), action: 'exit' })).toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  expect(await practice('enter')).toMatchObject({ ok: true, version: host.room!.version });
  const stale = { ...entering, commandId: randomUUID(), action: 'exit' } as const;
  expect(await host.socket.emitWithAck('room:practice', stale)).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
  expect(await practice('exit')).toMatchObject({ ok: true });
  expect(host.room).toMatchObject({ roomId, code, practiceSeat: null, members: [{ seat: 0 }, { seat: 1 }] });
  await waitFor(() => friend.room?.practiceSeat === null);
  expect(await friend.socket.emitWithAck('room:practice', { ...currentCommand(friend), action: 'exit' })).toMatchObject({ ok: true, version: host.room!.version });
  expect(await practice('enter')).toMatchObject({ ok: false, error: { code: 'PRACTICE_REQUIRES_SOLO' } });
});

it('cancels an in-flight board bot move when returning and retains its seat and difficulty', async () => {
  const delayed = Promise.withResolvers<SoloAction | undefined>();
  const evaluate = vi.spyOn(BoardBotEvaluator.prototype, 'evaluate').mockReturnValueOnce(delayed.promise);
  const server = await start();
  const { host, roomId } = await waiting(server, 'connect-four');
  expect(await host.socket.emitWithAck('room:bot:set', { ...currentCommand(host), seat: 1, level: 'thoughtful' })).toMatchObject({ ok: true });
  expect(await host.socket.emitWithAck('room:start', { ...currentCommand(host), boardSetup: { starter: 'computer', level: 'thoughtful' } })).toMatchObject({ ok: true });
  await waitFor(() => evaluate.mock.calls.length === 1);
  const signal = evaluate.mock.calls[0]![1];
  const applied = await host.socket.emitWithAck('room:return-to-waiting', currentCommand(host));
  expect(applied).toMatchObject({ ok: true });
  expect(signal.aborted).toBe(true);
  delayed.resolve({ type: 'drop', col: 0 });
  await delayed.promise;
  expect(server.database.raw.prepare('SELECT status,version,state_json FROM rooms WHERE id=?').get(roomId)).toEqual({
    status: 'waiting', version: host.room!.version, state_json: null,
  });
  expect(host.room?.boardBotSeats).toEqual([{ seat: 1, level: 'thoughtful' }]);
});

it('clears a previously ready 24-point host and blocks both members from starting a round until practice ends', async () => {
  const server = await start();
  const { host, roomId, code } = await waiting(server, 'twenty-four');
  const guest = await peer(server);
  expect(await setReady(host, roomId)).toMatchObject({ ok: true });
  expect(host.room?.members[0]?.ready).toBe(true);
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'enter' })).toMatchObject({ ok: true });
  expect(await joinRoom(guest, '好友', code)).toMatchObject({ ok: true });
  expect(guest.room?.members.map(({ ready }) => ready)).toEqual([false, false]);
  for (const client of [host, guest]) expect(await setReady(client, roomId)).toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  expect(guest.room?.status).toBe('waiting');
  await waitFor(() => host.room?.members.length === 2);
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'exit' })).toMatchObject({ ok: true });
  expect(await setReady(guest, roomId)).toMatchObject({ ok: true });
  expect(guest.room?.status).toBe('waiting');
  expect(await setReady(host, roomId)).toMatchObject({ ok: true });
  await waitFor(() => guest.room?.status === 'active');
});

it('uses a free poker seat first, then the lowest bot seat, and tracks practice ownership separately from a transferred host', async () => {
  const server = await start();
  const { host, roomId, code } = await waiting(server, 'texas-holdem');
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'enter' })).toMatchObject({ ok: false,
    error: { code: 'PRACTICE_UNAVAILABLE' } });
  for (const seat of [7, 5, 4, 3, 2, 1] as const) {
    expect(await host.socket.emitWithAck('poker:bot:set', { ...currentCommand(host), seat, level: 'easy' })).toMatchObject({ ok: true });
  }
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'enter' })).toMatchObject({ ok: true });
  expect(await host.socket.emitWithAck('poker:advice:set', { ...currentCommand(host), enabled: true })).toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  expect(await host.socket.emitWithAck('room:reopen', currentCommand(host))).toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  const first = await peer(server);
  const second = await peer(server);
  expect(await joinRoom(first, '先到', code)).toMatchObject({ ok: true });
  expect(first.room?.mySeat).toBe(6);
  expect(first.room?.botSeats).toHaveLength(6);
  expect(await joinRoom(second, '后到', code)).toMatchObject({ ok: true });
  expect(second.room?.mySeat).toBe(1);
  expect(second.room?.botSeats?.map(({ seat }) => seat)).toEqual([2, 3, 4, 5, 7]);
  host.socket.disconnect();
  await waitFor(() => first.room?.hostSeat === 6);
  expect(first.room?.practiceSeat).toBe(0);
  expect(await first.socket.emitWithAck('poker:bot:set', { ...currentCommand(first), seat: 2, level: null }))
    .toMatchObject({ ok: false, error: { code: 'ROOM_IN_PRACTICE' } });
  await reconnectPeer(host);
  await waitFor(() => host.room?.hostSeat === 6);
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'exit' })).toMatchObject({ ok: true });
  expect(host.room).toMatchObject({ roomId, code, practiceSeat: null, hostSeat: 6, members: [{ seat: 0 }, { seat: 1 }, { seat: 6 }] });
});

it('preserves practice through an expired online idle window and restart, then expires it using the ordinary offline timeout', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gamehall-room-mode-'));
  directories.push(directory);
  const file = path.join(directory, 'room.sqlite');
  const server = await start(file);
  const { host, roomId, code } = await waiting(server, 'twenty-four');
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'enter' })).toMatchObject({ ok: true });
  const version = host.room!.version;
  server.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(Date.now() - 1, roomId);
  server.roomService.sweep();
  expect(server.database.raw.prepare('SELECT practice_seat FROM rooms WHERE id=?').get(roomId)).toEqual({ practice_seat: 0 });
  await server.close();
  const restarted = await start(file);
  const restored = await peer(restarted, host.cookie);
  expect(restored.session.reconnectableRoomCode).toBe(code);
  await waitFor(() => restored.room?.version === version);
  expect(restored.room).toMatchObject({ roomId, code, status: 'waiting', practiceSeat: 0 });
  restored.socket.disconnect();
  const roomState = () => restarted.database.raw.prepare('SELECT cleanup_at_ms FROM rooms WHERE id=?').get(roomId) as { cleanup_at_ms: number } | undefined;
  const ownerState = () => restarted.database.raw.prepare('SELECT disconnected_at_ms FROM room_members WHERE room_id=?').get(roomId) as { disconnected_at_ms: number | null };
  await waitFor(() => ownerState().disconnected_at_ms !== null);
  const expiry = roomState()!.cleanup_at_ms;
  expect(expiry - ownerState().disconnected_at_ms!).toBe(2 * 60 * 60_000);
  restarted.roomService.sweep(expiry - 1);
  expect(roomState()).toBeDefined();
  restarted.roomService.sweep(expiry);
  expect(roomState()).toBeUndefined();
});

it('clears the practice marker when its owner leaves while a friend stays in the poker room', async () => {
  const server = await start();
  const { host, roomId, code } = await waiting(server, 'texas-holdem');
  expect(await host.socket.emitWithAck('poker:bot:set', { ...currentCommand(host), seat: 2, level: 'easy' })).toMatchObject({ ok: true });
  expect(await host.socket.emitWithAck('room:practice', { ...currentCommand(host), action: 'enter' })).toMatchObject({ ok: true });
  const friend = await peer(server);
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: true });
  expect(await leaveRoom(host, roomId)).toMatchObject({ ok: true });
  await waitFor(() => friend.room?.members.length === 1);
  expect(friend.room).toMatchObject({ roomId, code, hostSeat: 1, practiceSeat: null, botSeats: [{ seat: 2 }] });
  expect(await friend.socket.emitWithAck('room:start', currentCommand(friend))).toMatchObject({ ok: true });
});
