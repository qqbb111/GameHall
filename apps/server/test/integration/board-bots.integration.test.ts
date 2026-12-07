import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { chooseSoloMove, dotsAfter, dotsAndBoxesDefinition, type DotsEdge, type GomokuState, type SoloState } from '@gamehall/game-core';
import type { BoardBotGameId, BoardBotLevel, CommandAck, SetBoardBotCommand, StartRoomCommand } from '@gamehall/protocol';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import { TEST_ORIGIN, createPeer, createRoom, gameAction, joinRoom, leaveRoom, reconnectPeer, rematch, setReady, waitFor, type TestPeer } from '../helpers';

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

afterEach(async () => {
  for (const client of peers.splice(0)) client.socket.disconnect();
  for (const server of servers.splice(0).reverse()) await server.close();
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});

function setBot(client: TestPeer, command: SetBoardBotCommand): Promise<CommandAck> {
  return new Promise((resolve) => client.socket.emit('room:bot:set', command, resolve));
}

function startRoom(client: TestPeer, command: StartRoomCommand): Promise<CommandAck> {
  return new Promise((resolve) => client.socket.emit('room:start', command, resolve));
}

function startWithLevel(client: TestPeer, roomId: string, level: BoardBotLevel = 'easy') {
  return startRoom(client, { commandId: randomUUID(), roomId, expectedVersion: client.room!.version, boardSetup: { starter: 'human', level } });
}

async function boardRoom(server: RunningGameHallServer, gameId: BoardBotGameId) {
  const host = await peer(server);
  const created = await createRoom(host, '房主', gameId);
  if (!created.ok || !created.roomId || !created.code) throw new Error('room creation failed');
  expect(await setBot(host, { commandId: randomUUID(), roomId: created.roomId, expectedVersion: 0, seat: 1, level: 'easy' })).toMatchObject({ ok: true, version: 1 });
  await waitFor(() => host.room?.version === 1);
  return { host, roomId: created.roomId, code: created.code };
}

function state(client: TestPeer) {
  return client.game?.view as SoloState | undefined;
}

function moveCount(client: TestPeer) {
  const current = state(client);
  return current?.kind === 'dots-and-boxes' ? current.edgeCount : current?.moveCount ?? 0;
}

async function reachFirstBotMove(host: TestPeer, roomId: string, level: BoardBotLevel) {
  expect(await startWithLevel(host, roomId, level)).toMatchObject({ ok: true });
  await waitFor(() => host.game?.status === 'active');
  const opening = state(host)!;
  if (moveCount(host) === 0 && opening.turn === 0) {
    const action = chooseSoloMove(opening, 'easy');
    expect(await gameAction(host, roomId, host.game!.version, action)).toMatchObject({ ok: true });
  }
  await waitFor(() => moveCount(host) > 0 && state(host)?.turn === 0, 8_000);
}

it('reserves a versioned computer seat, rejects unauthorized changes, and frees the seat for a friend', async () => {
  const running = await start();
  const { host, roomId, code } = await boardRoom(running, 'connect-four');
  const friend = await peer(running);
  expect(host.room).toMatchObject({ members: [{ seat: 0, nickname: '房主' }], boardBotSeats: [{ seat: 1, level: 'easy' }] });
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
  const change = { commandId: randomUUID(), roomId, expectedVersion: 1, seat: 1, level: 'thoughtful' } as const;
  expect(await setBot(friend, change)).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
  expect(await setBot(host, { ...change, seat: 0 })).toMatchObject({ ok: false, error: { code: 'SEAT_OCCUPIED' } });
  expect(await setBot(host, { ...change, commandId: randomUUID(), level: 'hell' })).toMatchObject({ ok: false, error: { code: 'INVALID_BOT_LEVEL' } });
  const edit = { ...change, commandId: randomUUID() };
  const applied = await setBot(host, edit);
  expect(applied).toMatchObject({ ok: true, version: 2 });
  expect(await setBot(host, edit)).toEqual(applied);
  expect(await setBot(host, { ...edit, level: 'easy' })).toMatchObject({ ok: false, error: { code: 'COMMAND_ID_REUSED' } });
  expect(await setBot(host, { ...change, commandId: randomUUID(), level: null })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT', currentVersion: 2 } });
  expect(await setBot(host, { ...change, commandId: randomUUID(), expectedVersion: 2, level: null })).toMatchObject({ ok: true, version: 3 });
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: true, version: 4 });
  const continueLocal = (waitingVersion: number): Promise<CommandAck> => new Promise((resolve) =>
    host.socket.emit('room:leave', { commandId: randomUUID(), roomId, waitingVersion }, resolve));
  expect(await continueLocal(3)).toMatchObject({ ok: false, error: { code: 'WAITING_ROOM_CHANGED', currentVersion: 4 } });
  expect(await continueLocal(4)).toMatchObject({ ok: false, error: { code: 'WAITING_ROOM_CHANGED' } });
  expect(await setBot(friend, { ...change, commandId: randomUUID(), expectedVersion: 4 })).toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });
  expect(await setBot(host, { ...change, commandId: randomUUID(), expectedVersion: 4 })).toMatchObject({ ok: false, error: { code: 'SEAT_OCCUPIED' } });
  expect(await leaveRoom(friend, roomId)).toMatchObject({ ok: true, version: 5 });
  expect(await continueLocal(5)).toMatchObject({ ok: true });
});

it('clears prior readiness when adding a computer and only starts with explicit opening settings', async () => {
  const running = await start();
  const host = await peer(running);
  const created = await createRoom(host, '房主', 'connect-four');
  if (!created.ok || !created.roomId) throw new Error('room creation failed');
  const roomId = created.roomId;
  expect(await setReady(host, roomId)).toMatchObject({ ok: true, version: 1 });
  expect(host.room?.members[0]?.ready).toBe(true);
  expect(await setBot(host, { commandId: randomUUID(), roomId, expectedVersion: 1, seat: 1, level: 'easy' }))
    .toMatchObject({ ok: true, version: 2 });
  expect(host.room).toMatchObject({ status: 'waiting', members: [{ ready: false }] });
  expect(await setReady(host, roomId)).toMatchObject({ ok: false, error: { code: 'BOARD_SETUP_REQUIRED' } });
  expect(await startRoom(host, { commandId: randomUUID(), roomId, expectedVersion: 2 })).toMatchObject({ ok: false, error: { code: 'BOARD_SETUP_REQUIRED' } });
  expect(await startWithLevel(host, roomId, 'thoughtful')).toMatchObject({ ok: true, version: 3 });
  expect(host.room?.status).toBe('active');
  expect(host.room?.boardBotSeats).toEqual([{ seat: 1, level: 'thoughtful' }]);
});

it('rejects old versions, invalid levels and lost computer seats without a partial opening', async () => {
  const running = await start();
  const { host, roomId, code } = await boardRoom(running, 'connect-four');
  const opening = { commandId: randomUUID(), roomId, expectedVersion: 1, boardSetup: { starter: 'computer', level: 'hell' } } as const;
  expect(await startRoom(host, opening)).toMatchObject({ ok: false, error: { code: 'INVALID_BOT_LEVEL' } });
  expect(await startRoom(host, { ...opening, commandId: randomUUID(), expectedVersion: 0 })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
  expect(host.room).toMatchObject({ version: 1, status: 'waiting', boardBotSeats: [{ level: 'easy' }] });
  expect(host.game).toBeNull();
  expect(await setBot(host, { commandId: randomUUID(), roomId, expectedVersion: 1, seat: 1, level: null })).toMatchObject({ ok: true, version: 2 });
  expect(await startWithLevel(host, roomId, 'thoughtful')).toMatchObject({ ok: false, error: { code: 'PLAYERS_NOT_READY' } });
  const friend = await peer(running);
  expect(await joinRoom(friend, '好友', code)).toMatchObject({ ok: true, version: 3 });
  await waitFor(() => host.room?.version === 3);
  expect(await startWithLevel(friend, roomId, 'thoughtful')).toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });
  expect(await startWithLevel(host, roomId, 'thoughtful')).toMatchObject({ ok: false, error: { code: 'PLAYERS_NOT_READY' } });
  expect(await setReady(host, roomId)).toMatchObject({ ok: true });
  expect(await setReady(friend, roomId)).toMatchObject({ ok: true });
  await waitFor(() => host.room?.status === 'active');
  expect(host.room).toMatchObject({ status: 'active', boardBotSeats: [] });
});

it.each(['human', 'computer'] as const)('uses the actual Gomoku seat when %s opens and records one start receipt', async (starter) => {
  const running = await start();
  const host = await peer(running);
  const created = await createRoom(host, '房主', 'gomoku');
  if (!created.ok || !created.roomId) throw new Error('room creation failed');
  const roomId = created.roomId;
  running.database.transaction(() => {
    running.database.raw.prepare('UPDATE rooms SET host_seat=1 WHERE id=?').run(roomId);
    running.database.raw.prepare('UPDATE room_members SET seat=1 WHERE room_id=?').run(roomId);
  });
  expect(await setBot(host, { commandId: randomUUID(), roomId, expectedVersion: 0, seat: 0, level: 'easy' })).toMatchObject({ ok: true, version: 1 });
  const opening = { commandId: randomUUID(), roomId, expectedVersion: 1, boardSetup: { starter, level: 'hell' } } as const;
  const acknowledged = await startRoom(host, opening);
  expect(acknowledged).toMatchObject({ ok: true, version: 2 });
  expect(await startRoom(host, opening)).toEqual(acknowledged);
  expect(await startRoom(host, { ...opening, boardSetup: { ...opening.boardSetup, level: 'thoughtful' } }))
    .toMatchObject({ ok: false, error: { code: 'COMMAND_ID_REUSED' } });
  expect(host.room).toMatchObject({ status: 'active', hostSeat: 1, mySeat: 1, boardBotSeats: [{ seat: 0, level: 'hell' }] });
  if (starter === 'computer') await waitFor(() => moveCount(host) === 1, 8_000);
  const opened = state(host) as GomokuState;
  expect(opened).toMatchObject({ blackPlayer: starter === 'human' ? 1 : 0, turn: 1, moveCount: starter === 'human' ? 0 : 1 });
  expect(opened.deadlineAtMs).toBeGreaterThan(Date.now());
  expect(running.database.raw.prepare('SELECT round_no, next_round_at_ms FROM rooms WHERE id=?').get(roomId))
    .toEqual({ round_no: 1, next_round_at_ms: opened.deadlineAtMs });
});

it.each([
  { gameId: 'gomoku', level: 'hell' },
  { gameId: 'connect-four', level: 'thoughtful' },
  { gameId: 'reversi', level: 'easy' },
  { gameId: 'dots-and-boxes', level: 'thoughtful' },
] as const)('$gameId starts with one human and plays a server move at $level', async ({ gameId, level }) => {
  const running = await start();
  const { host, roomId } = await boardRoom(running, gameId);
  await reachFirstBotMove(host, roomId, level);
  expect(state(host)).toMatchObject({ kind: gameId, phase: 'playing', turn: 0 });
  expect(host.room?.members).toHaveLength(1);
  expect(await setBot(host, { commandId: randomUUID(), roomId, expectedVersion: host.game!.version, seat: 1, level: null }))
    .toMatchObject({ ok: false, error: { code: 'ROOM_ALREADY_STARTED' } });
  expect(await gameAction(host, roomId, host.game!.version, { type: 'resign' })).toMatchObject({ ok: true });
  await waitFor(() => host.game?.status === 'finished');
  expect(await rematch(host, roomId)).toMatchObject({ ok: true });
  await waitFor(() => host.game?.status === 'active');
  expect(host.room?.boardBotSeats).toEqual([{ seat: 1, level }]);
  expect(await leaveRoom(host, roomId)).toMatchObject({ ok: true });
  expect(running.database.raw.prepare('SELECT * FROM board_bot_seats WHERE room_id=?').get(roomId)).toBeUndefined();
});

it('accepts Gomoku undo instead of submitting the move computed for the stale turn', async () => {
  const running = await start();
  const { host, roomId } = await boardRoom(running, 'gomoku');
  await reachFirstBotMove(host, roomId, 'hell');
  const before = moveCount(host);
  const current = state(host) as GomokuState;
  const index = current.board.findIndex((stone) => stone === null);
  const placed = await gameAction(host, roomId, host.game!.version, { type: 'place', row: Math.floor(index / 15), col: index % 15 });
  if (!placed.ok || placed.version === undefined) throw new Error('placement failed');
  expect(await gameAction(host, roomId, placed.version, { type: 'requestUndo' })).toMatchObject({ ok: true });
  await waitFor(() => moveCount(host) === before && state(host)?.turn === 0);
  expect(state(host)).toMatchObject({ undoRequest: null });
});

it('keeps drawing after claiming boxes in the same turn', async () => {
  const running = await start();
  const { host, roomId } = await boardRoom(running, 'dots-and-boxes');
  expect(await startWithLevel(host, roomId)).toMatchObject({ ok: true });
  const setup: DotsEdge[] = [
    { type: 'drawEdge', orientation: 'H', row: 0, col: 0 },
    { type: 'drawEdge', orientation: 'H', row: 1, col: 0 },
    { type: 'drawEdge', orientation: 'H', row: 0, col: 1 },
    { type: 'drawEdge', orientation: 'H', row: 1, col: 1 },
    { type: 'drawEdge', orientation: 'V', row: 0, col: 0 },
  ];
  const opening = setup.reduce(dotsAfter, dotsAndBoxesDefinition.initialize(1));
  running.database.raw.prepare('UPDATE rooms SET state_json=?, version=version+1 WHERE id=?')
    .run(dotsAndBoxesDefinition.serialize(opening), roomId);
  running.roomService.emitSnapshots(roomId);
  await waitFor(() => moveCount(host) === 5);
  expect(await gameAction(host, roomId, host.game!.version, { type: 'drawEdge', orientation: 'V', row: 0, col: 2 })).toMatchObject({ ok: true });
  await waitFor(() => moveCount(host) >= 8 && state(host)?.turn === 0);
  expect(state(host)).toMatchObject({ scores: [0, 2] });
});

it('pauses a pending computer move and resumes after reconnect and service restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gamehall-board-bot-')); directories.push(directory);
  const file = path.join(directory, 'gamehall.sqlite');
  const service = await start(file);
  const { host, roomId } = await boardRoom(service, 'gomoku');
  await reachFirstBotMove(host, roomId, 'hell');
  const current = state(host) as GomokuState;
  const index = current.board.findIndex((stone) => stone === null);
  expect(await gameAction(host, roomId, host.game!.version, { type: 'place', row: Math.floor(index / 15), col: index % 15 })).toMatchObject({ ok: true });
  const before = moveCount(host);
  const roomRow = () => service.database.raw.prepare('SELECT status, state_json FROM rooms WHERE id=?').get(roomId) as { status: string; state_json: string };
  host.socket.disconnect();
  await waitFor(() => roomRow().status === 'paused');
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect((JSON.parse(roomRow().state_json) as GomokuState).moveCount).toBe(before);
  await reconnectPeer(host);
  await waitFor(() => host.room?.status === 'active');
  await service.close();
  const afterRestart = await start(file);
  const restored = await peer(afterRestart, host.cookie);
  await waitFor(() => restored.room?.status === 'active' && moveCount(restored) === before + 1, 8_000);
  expect(restored.room?.boardBotSeats).toEqual([{ seat: 1, level: 'hell' }]);
  expect(state(restored)?.turn).toBe(0);
});
