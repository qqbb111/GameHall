import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { legalQuoridorMoves, type GomokuState, type QuoridorState, type QuoridorView, type TwentyFourState, type TwentyFourView } from '@gamehall/game-core';
import { ROOM_VOICE_DURATION_HEADER, ROOM_VOICE_MAX_BYTES, roomVoicePath } from '@gamehall/protocol';
import { GameHallDatabase } from '../../src/database';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import {
  TEST_ORIGIN,
  createPeer,
  createRoom,
  gameAction,
  joinRoom,
  leaveRoom,
  reconnectPeer,
  rematch,
  sendMessage,
  setReady,
  startTwoPlayerRoom,
  waitFor,
  type TestPeer,
} from '../helpers';

const servers: RunningGameHallServer[] = [];
const peers: TestPeer[] = [];
const temporaryDirectories: string[] = [];

async function startServer(databasePath = ':memory:'): Promise<RunningGameHallServer> {
  const application = createGameHallServer({
    databasePath,
    host: '127.0.0.1',
    port: 0,
    isProduction: false,
    isTest: true,
    publicOrigin: TEST_ORIGIN,
    allowedOrigins: new Set([TEST_ORIGIN]),
    webDistPath: path.resolve('test', 'missing-web-dist'),
  });
  const running = await application.start();
  servers.push(running);
  return running;
}

function track<T extends readonly TestPeer[]>(...items: T): T {
  peers.push(...items);
  return items;
}

afterEach(async () => {
  for (const peer of peers.splice(0)) peer.socket.disconnect();
  for (const server of servers.splice(0).reverse()) await server.close();
  for (const directory of temporaryDirectories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('GameHall realtime rooms', () => {
  it('连续建房与离房都成功，只有第九次成功建房给创建者一次提醒', async () => {
    const running = await startServer();
    const [host, other] = track(await createPeer(running.url), await createPeer(running.url));
    const errors: string[] = [];
    host.socket.on('command:error', error => errors.push(error.code));
    expect(await createRoom(host, '  ', 'gomoku')).toMatchObject({ ok: false });
    await waitFor(() => errors.length === 1);
    errors.length = 0;
    for (let n = 1; n <= 13; n++) {
      const result = await createRoom(host, '小松', n % 2 ? 'texas-holdem' : 'gomoku');
      if (!result.ok || !result.roomId) throw new Error(`第 ${n} 次建房失败`);
      expect(result.warning).toBe(n === 9 ? 'FREQUENT_ROOM_CREATION' : undefined);
      expect(host.room).toMatchObject({ roomId: result.roomId, status: 'waiting', code: result.code });
      expect(await leaveRoom(host, result.roomId)).toMatchObject({ ok: true });
      if (n === 8) {
        const independent = await createRoom(other, '白露', 'texas-holdem');
        expect(independent).toMatchObject({ ok: true });
        expect(independent).not.toHaveProperty('warning');
        host.socket.disconnect();
        await reconnectPeer(host);
      }
    }
    expect(errors).toEqual([]);
    expect(await createRoom(other, '白露', 'gomoku')).toMatchObject({ ok: false, error: { code: 'ALREADY_IN_ROOM' } });
  });

  it('五子棋双方确认悔棋，暂停冻结棋钟，恢复后按服务端截止时间判负', async () => {
    const running = await startServer();
    const { host, guest, roomId } = await startTwoPlayerRoom(running.url, 'gomoku');
    track(host, guest);
    const view = () => host.game!.view as GomokuState;
    const initial = view();
    const [black, white] = initial.blackPlayer === 0 ? [host, guest] : [guest, host];
    expect(initial.deadlineAtMs! - host.game!.serverTimeMs).toBeGreaterThan(117_000);
    expect(initial.deadlineAtMs! - host.game!.serverTimeMs).toBeLessThanOrEqual(120_000);
    const placed = await gameAction(black, roomId, host.room!.version, { type: 'place', row: 7, col: 7 });
    if (!placed.ok) throw new Error(placed.error.message);
    const requested = await gameAction(black, roomId, placed.version!, { type: 'requestUndo' });
    if (!requested.ok) throw new Error(requested.error.message);
    await waitFor(() => view().undoRequest?.requestedBy === initial.blackPlayer);
    const id = randomUUID();
    const accepted = await gameAction(white, roomId, requested.version!, { type: 'respondUndo', accept: true }, id);
    expect(accepted.ok).toBe(true);
    expect(await gameAction(white, roomId, requested.version!, { type: 'respondUndo', accept: true }, id)).toEqual(accepted);
    await waitFor(() => view().moveCount === 0 && view().undoRequest === null);

    const nearDeadline = Date.now() + 8_000;
    running.database.raw.prepare('UPDATE rooms SET state_json=?, next_round_at_ms=? WHERE id=?')
      .run(JSON.stringify({ ...view(), deadlineAtMs: nearDeadline }), nearDeadline, roomId);
    guest.socket.disconnect();
    await waitFor(() => host.game?.status === 'paused');
    const remaining = view().deadlineAtMs! - host.game!.serverTimeMs;
    expect(remaining).toBeGreaterThan(0); expect(remaining).toBeLessThanOrEqual(8_000);
    running.roomService.sweep(nearDeadline + 1);
    expect(host.game?.status).toBe('paused');
    await reconnectPeer(guest);
    await waitFor(() => host.game?.status === 'active');
    const resumed = view();
    expect(resumed.deadlineAtMs! - host.game!.serverTimeMs).toBeGreaterThan(remaining - 500);
    expect(resumed.deadlineAtMs! - host.game!.serverTimeMs).toBeLessThanOrEqual(remaining);
    running.roomService.sweep(resumed.deadlineAtMs!);
    await waitFor(() => host.game?.status === 'finished' && guest.game?.status === 'finished');
    expect(view().result).toEqual({ type: 'win', winner: 1 - initial.blackPlayer, reason: 'timeout' });
    expect(view().moves).toEqual([]); expect(view().deadlineAtMs).toBeNull();
  });

  it('两个真实客户端完成五子棋整局、幂等/乱序校验、消息和交换阵营复赛', async () => {
    const running = await startServer();
    const started = await startTwoPlayerRoom(running.url, 'gomoku');
    const [host, guest] = track(started.host, started.guest);
    const roomId = started.roomId;
    const initial = host.game!.view as GomokuState;
    const bySeat: Record<0 | 1, TestPeer> = { 0: host, 1: guest };
    const black = bySeat[initial.blackPlayer];
    const white = bySeat[initial.blackPlayer === 0 ? 1 : 0];
    let version = host.room!.version;

    const unacknowledgedMessage = new Promise<{ content: string }>((resolve) => {
      guest.socket.once('room:message', resolve);
    });
    (host.socket as unknown as { emit: (event: string, payload: unknown) => void })
      .emit('room:message:send', { messageId: randomUUID(), roomId, content: '👍' });
    await expect(unacknowledgedMessage).resolves.toMatchObject({ content: '👍' });
    expect((await fetch(`${running.url}/healthz`)).ok).toBe(true);

    const messageReceived = new Promise<{ content: string; nickname: string }>((resolve) => {
      guest.socket.once('room:message', resolve);
    });
    expect(await sendMessage(host, roomId, '👏')).toMatchObject({ ok: true });
    await expect(messageReceived).resolves.toMatchObject({ content: '👏', nickname: '木纹棋手' });

    const firstActionId = randomUUID();
    const first = await gameAction(black, roomId, version, { type: 'place', row: 0, col: 0 }, firstActionId);
    expect(first).toMatchObject({ ok: true });
    if (!first.ok) return;
    version = first.version!;
    expect(await gameAction(black, roomId, version - 1, { type: 'place', row: 0, col: 0 }, firstActionId)).toEqual(first);
    const storedAfterFirst = running.database.raw.prepare('SELECT version FROM rooms WHERE id=?').get(roomId) as { version: number };
    expect(storedAfterFirst.version).toBe(version);

    const stale = await gameAction(white, roomId, version - 1, { type: 'place', row: 1, col: 0 });
    expect(stale).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT', currentVersion: version } });

    for (let col = 0; col < 4; col += 1) {
      const whiteMove = await gameAction(white, roomId, version, { type: 'place', row: 1, col });
      expect(whiteMove).toMatchObject({ ok: true });
      if (!whiteMove.ok) return;
      version = whiteMove.version!;
      const blackMove = await gameAction(black, roomId, version, { type: 'place', row: 0, col: col + 1 });
      expect(blackMove).toMatchObject({ ok: true });
      if (!blackMove.ok) return;
      version = blackMove.version!;
    }

    await waitFor(() => host.room?.status === 'finished' && guest.room?.status === 'finished');
    const finished = host.game!.view as GomokuState;
    expect(finished.result).toEqual({ type: 'win', winner: initial.blackPlayer, reason: 'line' });
    expect(finished.winningLine).toHaveLength(5);

    expect(await rematch(host, roomId)).toMatchObject({ ok: true });
    expect(await rematch(guest, roomId)).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'active' && (host.game!.view as GomokuState).phase === 'playing');
    expect((host.game!.view as GomokuState).blackPlayer).toBe(initial.blackPlayer === 0 ? 1 : 0);
  });

  it('房间消息实时同步、按字素校验、幂等去重、保留最近 100 条并随房间级联清理', async () => {
    const running = await startServer();
    const started = await startTwoPlayerRoom(running.url, 'gomoku');
    const [host, guest] = track(started.host, started.guest);
    const messageId = randomUUID();

    expect(await sendMessage(host, started.roomId, '  今晚   再来一局  ', messageId)).toMatchObject({ ok: true });
    await waitFor(() => guest.messages.some((message) => message.messageId === messageId));
    expect(guest.messages.find((message) => message.messageId === messageId)).toMatchObject({ content: '今晚 再来一局', nickname: '木纹棋手' });

    const receivedCount = guest.messages.length;
    expect(await sendMessage(host, started.roomId, '今晚 再来一局', messageId)).toMatchObject({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(guest.messages).toHaveLength(receivedCount);
    expect(await sendMessage(host, started.roomId, '换一条内容', messageId)).toMatchObject({ ok: false, error: { code: 'MESSAGE_ID_REUSED' } });
    expect(await sendMessage(host, started.roomId, '棋'.repeat(101))).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
    expect(await sendMessage(host, started.roomId, '坏\u0000消息')).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
    expect(await sendMessage(host, started.roomId, '<img src=x onerror=alert(1)>')).toMatchObject({ ok: true });

    for (let index = 0; index < 101; index += 1) {
      expect(running.roomService.sendMessage(host.session.sessionId, {
        messageId: randomUUID(), roomId: started.roomId, content: `第 ${index + 1} 条`,
      })).toMatchObject({ ok: true });
    }
    expect(running.database.raw.prepare('SELECT COUNT(*) AS count FROM room_messages WHERE room_id=?').get(started.roomId)).toEqual({ count: 100 });

    guest.messages = [];
    guest.socket.disconnect();
    await reconnectPeer(guest);
    await waitFor(() => guest.messages.length === 100);
    expect(guest.messages[0]?.content).toBe('第 2 条');
    expect(guest.messages[99]?.content).toBe('第 101 条');

    const loneHost = track(await createPeer(running.url))[0];
    const created = await createRoom(loneHost, '独坐棋手', 'gomoku');
    if (!created.ok || !created.roomId) return;
    expect(await sendMessage(loneHost, created.roomId, '临别一言')).toMatchObject({ ok: true });
    expect(await leaveRoom(loneHost, created.roomId)).toMatchObject({ ok: true });
    expect(running.database.raw.prepare('SELECT COUNT(*) AS count FROM room_messages WHERE room_id=?').get(created.roomId)).toEqual({ count: 0 });
  });

  it('等待区语音凭会话和成员身份读写，重试只广播一次并拒绝跨房间与冲突内容', async () => {
    const running = await startServer();
    const [host, guest, outsider] = track(await createPeer(running.url), await createPeer(running.url), await createPeer(running.url));
    const created = await createRoom(host, '在座玩家', 'texas-holdem');
    if (!created.ok || !created.roomId || !created.code) throw new Error('room creation failed');
    const other = await createRoom(outsider, '另桌玩家', 'gomoku');
    if (!other.ok || !other.roomId) throw new Error('other room creation failed');
    const roomId = created.roomId;
    expect(await joinRoom(guest, '原座玩家', created.code)).toMatchObject({ ok: true });
    const tone = Uint8Array.from(await readFile(new URL('../fixtures/voice-tone.webm', import.meta.url)));
    const messageId = randomUUID();
    const url = running.url + roomVoicePath(roomId, messageId);
    const auth = (peer: TestPeer) => ({ Cookie: peer.cookie, 'X-GameHall-Socket-Proof': peer.session.socketProof });
    const upload = (peer: TestPeer, body = tone, headers: Record<string, string> = {}, endpoint = url) => fetch(endpoint, {
      method: 'POST', body,
      headers: { ...auth(peer), 'Content-Type': 'audio/webm;codecs=opus', [ROOM_VOICE_DURATION_HEADER]: '150', ...headers },
    });
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, { headers: { Cookie: host.cookie } })).status).toBe(401);
    expect((await upload(host, tone, { Origin: 'https://unrelated.test' })).status).toBe(403);
    expect((await upload(outsider)).status).toBe(404);
    expect((await upload(guest, tone, { 'Content-Type': 'audio/wav' })).status).toBe(415);
    expect((await upload(guest, tone, { [ROOM_VOICE_DURATION_HEADER]: '60001' })).status).toBe(400);
    expect((await upload(guest, new Uint8Array(16))).status).toBe(400);
    expect((await upload(guest, new Uint8Array(ROOM_VOICE_MAX_BYTES + 1))).status).toBe(413);
    expect(guest.socket.connected).toBe(true);

    let broadcastCount = 0;
    host.socket.on('room:message', msg => { if (msg.messageId === messageId) broadcastCount += 1; });
    expect((await upload(guest, tone, { Origin: TEST_ORIGIN })).status).toBe(200);
    const expected = { roomId, messageId, seat: 1, nickname: '原座玩家', content: '语音消息', voice: { durationMs: 150 } };
    await waitFor(() => host.messages.length === 1 && guest.messages.length === 1);
    expect(host.messages[0]).toEqual({ ...expected, isMine: false, sentAtMs: expect.any(Number) });
    expect(guest.messages[0]).toEqual({ ...expected, isMine: true, sentAtMs: expect.any(Number) });
    const playback = await fetch(url, { headers: auth(host) });
    expect(playback.status).toBe(200);
    expect(playback.headers.get('Content-Type')).toBe('audio/webm');
    expect(playback.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await playback.arrayBuffer())).toEqual(tone);
    expect((await fetch(url, { headers: auth(outsider) })).status).toBe(404);
    const wrongRoom = running.url + roomVoicePath(other.roomId, messageId);
    expect((await fetch(wrongRoom, { headers: auth(outsider) })).status).toBe(404);
    expect((await upload(outsider, tone, {}, wrongRoom)).status).toBe(409);

    expect((await upload(guest)).status).toBe(200);
    expect((await upload(host)).status).toBe(409);
    expect((await upload(guest, tone, { [ROOM_VOICE_DURATION_HEADER]: '151' })).status).toBe(409);
    const different = tone.slice();
    different[different.length - 1]! ^= 1;
    expect((await upload(guest, different)).status).toBe(409);
    expect(await sendMessage(guest, roomId, '语音消息', messageId)).toMatchObject({ ok: false, error: { code: 'MESSAGE_ID_REUSED' } });
    const textId = randomUUID();
    expect(await sendMessage(guest, roomId, '语音消息', textId)).toMatchObject({ ok: true });
    expect((await upload(guest, tone, {}, running.url + roomVoicePath(roomId, textId))).status).toBe(409);
    await waitFor(() => host.messages.some(item => item.messageId === textId));
    expect(broadcastCount).toBe(1);
    expect(await leaveRoom(guest, roomId)).toMatchObject({ ok: true });
    expect((await fetch(url, { headers: auth(guest) })).status).toBe(404);
    const replacement = track(await createPeer(running.url))[0];
    expect(await joinRoom(replacement, '新座玩家', created.code)).toMatchObject({ ok: true });
    await waitFor(() => replacement.messages.length === 2);
    expect(replacement.room?.mySeat).toBe(1);
    expect(replacement.messages[0]).toMatchObject({ ...expected, isMine: false });
    expect(replacement.messages[1]).toMatchObject({ messageId: textId, seat: 1, isMine: false });
  });

  it('Ogg 和 MP4 可在重连后播放，混合历史裁剪及关闭房间会清理语音数据', async () => {
    const running = await startServer();
    const host = track(await createPeer(running.url))[0];
    const created = await createRoom(host, '测试房主', 'gomoku');
    if (!created.ok || !created.roomId) throw new Error('room creation failed');
    const roomId = created.roomId;
    const auth = { Cookie: host.cookie, 'X-GameHall-Socket-Proof': host.session.socketProof };
    const clips = [
      { messageId: randomUUID(), type: 'audio/ogg', file: 'voice-tone.ogg' },
      { messageId: randomUUID(), type: 'audio/mp4', file: 'voice-tone.m4a' },
    ];
    for (const clip of clips) {
      const body = Uint8Array.from(await readFile(new URL(`../fixtures/${clip.file}`, import.meta.url)));
      const url = running.url + roomVoicePath(roomId, clip.messageId);
      const response = await fetch(url, {
        method: 'POST', body, headers: { ...auth, 'Content-Type': clip.type, [ROOM_VOICE_DURATION_HEADER]: '150' },
      });
      expect(response.status).toBe(200);
    }
    for (let index = 0; index < 99; index += 1) {
      expect(running.roomService.sendMessage(host.session.sessionId, {
        roomId, messageId: randomUUID(), content: `文本 ${index}`,
      }).ok).toBe(true);
    }
    const [trimmed, kept] = clips;
    expect((await fetch(running.url + roomVoicePath(roomId, trimmed!.messageId), { headers: auth })).status).toBe(404);
    expect(running.database.raw.prepare('SELECT message_id FROM room_voice_messages').all()).toEqual([{ message_id: kept!.messageId }]);
    host.messages = [];
    host.socket.disconnect();
    await reconnectPeer(host);
    await waitFor(() => host.messages.length === 100 && host.messages[0]?.messageId === kept!.messageId);
    expect(host.messages[0]).toMatchObject({ voice: { durationMs: 150 }, isMine: true });
    const playback = await fetch(running.url + roomVoicePath(roomId, kept!.messageId), { headers: auth });
    expect(playback.headers.get('Content-Type')).toBe(kept!.type);
    expect(Buffer.from(await playback.arrayBuffer())).toEqual(await readFile(new URL(`../fixtures/${kept!.file}`, import.meta.url)));
    expect(await leaveRoom(host, roomId)).toMatchObject({ ok: true });
    expect(running.database.raw.prepare('SELECT * FROM room_voice_messages').all()).toEqual([]);
  });

  it('断线后暂停并可凭原 Cookie 恢复，超时后由服务器判负', async () => {
    const running = await startServer();
    const started = await startTwoPlayerRoom(running.url, 'gomoku');
    const [host, guest] = track(started.host, started.guest);

    running.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(Date.now() - 1, started.roomId);
    guest.socket.disconnect();
    await waitFor(() => host.room?.status === 'paused' && host.room.members.some((member) => member.seat === 1 && !member.online));
    expect(host.room?.pauseReason).toBe('disconnect');
    const pausedVersion = host.room!.version;

    await reconnectPeer(guest);
    await waitFor(() => host.room?.status === 'active' && guest.room?.status === 'active');
    expect(host.room!.version).toBeGreaterThan(pausedVersion);

    guest.socket.disconnect();
    await waitFor(() => host.room?.status === 'paused');
    const nowMs = Date.now();
    running.database.raw.prepare('UPDATE room_members SET disconnect_deadline_ms=? WHERE room_id=? AND seat=1')
      .run(nowMs - 1, started.roomId);
    await reconnectPeer(guest);
    await waitFor(() => host.room?.status === 'finished');
    expect((host.game!.view as GomokuState).result).toEqual({ type: 'win', winner: 0, reason: 'disconnect' });
  });

  it('等待开局与复赛都不会把离线玩家带入新局', async () => {
    const running = await startServer();
    const [host, guest] = track(await createPeer(running.url), await createPeer(running.url));
    const created = await createRoom(host, '先手', 'gomoku');
    expect(created).toMatchObject({ ok: true });
    if (!created.ok || !created.roomId || !created.code) return;
    expect(await joinRoom(guest, '后手', created.code)).toMatchObject({ ok: true });
    expect(await setReady(host, created.roomId)).toMatchObject({ ok: true });
    host.socket.disconnect();
    await waitFor(() => guest.room?.members.some((member) => member.seat === 0 && !member.online) === true);
    expect(guest.room?.members.find((member) => member.seat === 0)?.ready).toBe(false);
    expect(await setReady(guest, created.roomId)).toMatchObject({ ok: true });
    expect((running.database.raw.prepare('SELECT status FROM rooms WHERE id=?').get(created.roomId) as { status: string }).status).toBe('waiting');

    await reconnectPeer(host);
    await waitFor(() => host.room?.members.every((member) => member.online) === true);
    expect(await setReady(host, created.roomId)).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'active' && guest.room?.status === 'active');

    expect(await gameAction(host, created.roomId, host.room!.version, { type: 'resign' })).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'finished' && guest.room?.status === 'finished');
    expect(await rematch(host, created.roomId)).toMatchObject({ ok: true });
    host.socket.disconnect();
    await waitFor(() => guest.room?.members.some((member) => member.seat === 0 && !member.online) === true);
    expect(guest.room?.members.find((member) => member.seat === 0)?.rematchReady).toBe(false);
    expect(await rematch(guest, created.roomId)).toMatchObject({ ok: true });
    expect((running.database.raw.prepare('SELECT status FROM rooms WHERE id=?').get(created.roomId) as { status: string }).status).toBe('finished');

    await reconnectPeer(host);
    await waitFor(() => host.room?.members.every((member) => member.online) === true);
    expect(await rematch(host, created.roomId)).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'active' && guest.room?.status === 'active');
  });

  it('活跃房离开会判负并真正退出成员与推送范围', async () => {
    const running = await startServer();
    const started = await startTwoPlayerRoom(running.url, 'gomoku');
    const [host, guest] = track(started.host, started.guest);
    expect(await leaveRoom(guest, started.roomId)).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'finished' && host.room.members.length === 1);
    expect((host.game!.view as GomokuState).result).toEqual({ type: 'win', winner: 0, reason: 'leave' });
    expect(running.database.raw.prepare('SELECT COUNT(*) AS count FROM room_members WHERE room_id=?').get(started.roomId)).toEqual({ count: 1 });
    expect(await sendMessage(guest, started.roomId, '👍')).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
    guest.room = null;
    running.roomService.emitSnapshots(started.roomId);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(guest.room).toBeNull();
    expect(await rematch(host, started.roomId)).toMatchObject({ ok: false, error: { code: 'REMATCH_UNAVAILABLE' } });
  });

  it('两个真实客户端完整走完路墙棋与 24 点五分赛，并覆盖墙、冷却和超时', async () => {
    const running = await startServer();
    const quoridor = await startTwoPlayerRoom(running.url, 'quoridor');
    const [qHost, qGuest] = track(quoridor.host, quoridor.guest);
    running.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(Date.now() - 1, quoridor.roomId);
    running.roomService.sweep();
    expect((running.database.raw.prepare('SELECT status FROM rooms WHERE id=?').get(quoridor.roomId) as { status: string }).status).toBe('active');
    const bySeat: Record<0 | 1, TestPeer> = { 0: qHost, 1: qGuest };
    const initialQuoridor = qHost.game!.view as QuoridorView;
    const wallActor = bySeat[initialQuoridor.turn];
    const wallPlaced = await gameAction(wallActor, quoridor.roomId, qHost.room!.version, {
      type: 'placeWall', row: 0, col: 0, orientation: 'H',
    });
    expect(wallPlaced).toMatchObject({ ok: true });
    if (!wallPlaced.ok) return;
    expect((JSON.parse((running.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(quoridor.roomId) as { state_json: string }).state_json) as QuoridorState).walls)
      .toContainEqual({ row: 0, col: 0, orientation: 'H' });
    const illegalRepeat = await gameAction(wallActor, quoridor.roomId, wallPlaced.version!, { type: 'move', row: 7, col: 4 });
    expect(illegalRepeat).toMatchObject({ ok: false, error: { code: 'NOT_YOUR_TURN' } });

    let finalQuoridor: QuoridorState | null = null;
    let winningVersion: number | null = null;
    for (let turn = 0; turn < 80; turn += 1) {
      const row = running.database.raw.prepare('SELECT version, state_json FROM rooms WHERE id=?').get(quoridor.roomId) as { version: number; state_json: string };
      const authoritative = JSON.parse(row.state_json) as QuoridorState;
      if (authoritative.phase === 'finished') {
        finalQuoridor = authoritative;
        break;
      }
      const actor = bySeat[authoritative.turn];
      const target = legalQuoridorMoves(authoritative, authoritative.turn)
        .sort((left, right) => Math.abs(left.row - authoritative.goalRows[authoritative.turn]) - Math.abs(right.row - authoritative.goalRows[authoritative.turn]))[0]!;
      const moved = await gameAction(actor, quoridor.roomId, row.version, { type: 'move', ...target });
      expect(moved).toMatchObject({ ok: true });
      if (!moved.ok) continue;
      const persisted = running.database.raw.prepare('SELECT status, version, state_json FROM rooms WHERE id=?').get(quoridor.roomId) as { status: string; version: number; state_json: string };
      const persistedState = JSON.parse(persisted.state_json) as QuoridorState;
      if (persistedState.phase === 'finished') {
        finalQuoridor = persistedState;
        winningVersion = moved.version!;
        expect(persisted.status).toBe('finished');
        expect(persisted.version).toBe(winningVersion);
        expect(persistedState.result).toMatchObject({ type: 'win', winner: authoritative.turn, reason: 'goal' });
        break;
      }
    }
    expect(finalQuoridor?.wallsRemaining).not.toEqual([10, 10]);
    expect(winningVersion).not.toBeNull();
    await waitFor(() => qHost.room?.status === 'finished' && qGuest.room?.status === 'finished'
      && (qHost.game?.view as QuoridorView | undefined)?.result !== null
      && (qGuest.game?.view as QuoridorView | undefined)?.result !== null);
    expect(qHost.room?.version).toBe(winningVersion);
    expect(qGuest.room?.version).toBe(winningVersion);
    expect(qHost.game?.version).toBe(winningVersion);
    expect(qGuest.game?.version).toBe(winningVersion);
    expect((qHost.game?.view as QuoridorView).result).toEqual(finalQuoridor?.result);
    expect((qGuest.game?.view as QuoridorView).result).toEqual(finalQuoridor?.result);
    expect(await gameAction(qHost, quoridor.roomId, winningVersion!, { type: 'move', row: 0, col: 0 }))
      .toMatchObject({ ok: false, error: { code: 'GAME_NOT_ACTIVE' } });

    const twentyFour = await startTwoPlayerRoom(running.url, 'twenty-four');
    const [tHost, tGuest] = track(twentyFour.host, twentyFour.guest);
    const publicView = tHost.game!.view as TwentyFourView;
    expect(publicView.solution).toBeNull();
    expect(publicView.cards).toHaveLength(4);
    const row = running.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(twentyFour.roomId) as { state_json: string };
    const authoritative = JSON.parse(row.state_json) as TwentyFourState;
    const expectedVersion = tHost.room!.version;
    const outcomes = await Promise.all([
      gameAction(tHost, twentyFour.roomId, expectedVersion, { type: 'submit', expression: authoritative.canonicalSolution }),
      gameAction(tGuest, twentyFour.roomId, expectedVersion, { type: 'submit', expression: authoritative.canonicalSolution }),
    ]);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    await waitFor(() => (tHost.game!.view as TwentyFourView).phase === 'revealing');
    const revealed = tHost.game!.view as TwentyFourView;
    expect(revealed.scores[0] + revealed.scores[1]).toBe(1);
    expect(revealed.solution).toBe(authoritative.canonicalSolution);

    const firstScorer = revealed.roundOutcome?.winner;
    expect(firstScorer).not.toBeNull();
    if (firstScorer === null || firstScorer === undefined) return;
    const twentyFourBySeat: Record<0 | 1, TestPeer> = { 0: tHost, 1: tGuest };
    const scorer = twentyFourBySeat[firstScorer];
    const opponent = twentyFourBySeat[firstScorer === 0 ? 1 : 0];

    const advanceRound = async (): Promise<TwentyFourState> => {
      running.database.raw.prepare('UPDATE rooms SET next_round_at_ms=? WHERE id=?').run(Date.now() - 1, twentyFour.roomId);
      running.roomService.sweep();
      await waitFor(() => (tHost.game!.view as TwentyFourView).phase === 'answering');
      const nextRow = running.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(twentyFour.roomId) as { state_json: string };
      return JSON.parse(nextRow.state_json) as TwentyFourState;
    };

    let current = await advanceRound();
    const badExpression = `${current.cards[0].rank}^${current.cards[1].rank}+${current.cards[2].rank}+${current.cards[3].rank}`;
    const wrong = await gameAction(opponent, twentyFour.roomId, tHost.room!.version, { type: 'submit', expression: badExpression });
    expect(wrong).toMatchObject({ ok: false });
    if (wrong.ok || wrong.error.currentVersion === undefined) return;
    const wrongVersion = wrong.error.currentVersion;
    const coolingDown = await gameAction(opponent, twentyFour.roomId, wrongVersion, { type: 'submit', expression: current.canonicalSolution });
    expect(coolingDown).toMatchObject({ ok: false, error: { code: 'COOLDOWN' } });
    const secondPoint = await gameAction(scorer, twentyFour.roomId, wrongVersion, { type: 'submit', expression: current.canonicalSolution });
    expect(secondPoint).toMatchObject({ ok: true });
    await waitFor(() => (tHost.game!.view as TwentyFourView).phase === 'revealing');

    current = await advanceRound();
    current.deadlineAtMs = Date.now() - 1;
    running.database.raw.prepare('UPDATE rooms SET state_json=? WHERE id=?').run(JSON.stringify(current), twentyFour.roomId);
    running.roomService.sweep();
    await waitFor(() => (tHost.game!.view as TwentyFourView).roundOutcome?.type === 'timeout');
    expect((tHost.game!.view as TwentyFourView).scores[firstScorer]).toBe(2);

    while (true) {
      current = await advanceRound();
      const point = await gameAction(scorer, twentyFour.roomId, tHost.room!.version, { type: 'submit', expression: current.canonicalSolution });
      expect(point).toMatchObject({ ok: true });
      const afterPointRow = running.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(twentyFour.roomId) as { state_json: string };
      const afterPoint = JSON.parse(afterPointRow.state_json) as TwentyFourState;
      if (afterPoint.winner !== null) {
        await waitFor(() => tHost.room?.status === 'finished');
        break;
      }
      await waitFor(() => (tHost.game!.view as TwentyFourView).phase === 'revealing');
    }
    const finishedTwentyFour = tHost.game!.view as TwentyFourView;
    expect(finishedTwentyFour.scores[firstScorer]).toBe(5);
    expect(finishedTwentyFour.winner).toBe(firstScorer);
  });

  it('服务重启后从 SQLite 恢复暂停房，双方十分钟窗口内回来后继续', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'gamehall-restart-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'gamehall.sqlite');
    const firstServer = await startServer(databasePath);
    const started = await startTwoPlayerRoom(firstServer.url, 'gomoku');
    const [oldHost, oldGuest] = track(started.host, started.guest);
    const originalState = oldHost.game!.view as GomokuState;
    expect(await sendMessage(oldHost, started.roomId, '重启后还在')).toMatchObject({ ok: true });

    await firstServer.close();
    // Simulate a crash with exactly 18 seconds left at the last process heartbeat.
    const snapshot = new GameHallDatabase(databasePath);
    const oldDeadline = Date.now() - 60_000;
    snapshot.raw.prepare("UPDATE rooms SET status='active', pause_reason=NULL, state_json=?, next_round_at_ms=? WHERE id=?")
      .run(JSON.stringify({ ...originalState, deadlineAtMs: oldDeadline }), oldDeadline, started.roomId);
    snapshot.raw.prepare('UPDATE server_runtime SET heartbeat_at_ms=? WHERE singleton=1').run(oldDeadline - 18_000);
    snapshot.close();
    const secondServer = await startServer(databasePath);
    const [newHost, newGuest] = track(
      await createPeer(secondServer.url, oldHost.cookie),
      await createPeer(secondServer.url, oldGuest.cookie),
    );
    await waitFor(() => newHost.room?.status === 'active' && newGuest.room?.status === 'active');
    expect(newHost.room?.code).toBe(oldHost.room?.code);
    expect((newHost.game!.view as GomokuState).blackPlayer).toBe(originalState.blackPlayer);
    const restored = (newHost.game!.view as GomokuState).deadlineAtMs! - newHost.game!.serverTimeMs;
    expect(restored).toBeGreaterThan(17_000); expect(restored).toBeLessThanOrEqual(18_000);
    expect(newHost.room!.version).toBeGreaterThan(oldHost.room!.version);
    await waitFor(() => newHost.messages.some((message) => message.content === '重启后还在'));
    expect(newGuest.messages).toEqual(expect.arrayContaining([expect.objectContaining({ content: '重启后还在', nickname: '木纹棋手' })]));
  });

  it('24 点服务重启后恢复同一权威题面、分数和剩余计时', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'gamehall-24-restart-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'gamehall.sqlite');
    const firstServer = await startServer(databasePath);
    const started = await startTwoPlayerRoom(firstServer.url, 'twenty-four');
    const [oldHost, oldGuest] = track(started.host, started.guest);
    const before = JSON.parse((firstServer.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(started.roomId) as { state_json: string }).state_json) as TwentyFourState;

    await firstServer.close();
    // Model a hard process loss: the durable room row remained active, and the
    // last heartbeat says exactly 15 seconds of the question were unspent.
    const crashSnapshot = new GameHallDatabase(databasePath);
    const oldDeadlineAtMs = Date.now() - 60_000;
    crashSnapshot.raw.prepare(`
      UPDATE rooms SET status='active', pause_reason=NULL, paused_remaining_ms=NULL,
        restart_deadline_ms=NULL, state_json=? WHERE id=?
    `).run(JSON.stringify({ ...before, deadlineAtMs: oldDeadlineAtMs }), started.roomId);
    crashSnapshot.raw.prepare(`
      INSERT INTO server_runtime(singleton, heartbeat_at_ms) VALUES (1, ?)
      ON CONFLICT(singleton) DO UPDATE SET heartbeat_at_ms=excluded.heartbeat_at_ms
    `).run(oldDeadlineAtMs - 15_000);
    crashSnapshot.close();
    const secondServer = await startServer(databasePath);
    const [newHost, newGuest] = track(
      await createPeer(secondServer.url, oldHost.cookie),
      await createPeer(secondServer.url, oldGuest.cookie),
    );
    await waitFor(() => newHost.room?.status === 'active' && newGuest.room?.status === 'active');
    const after = JSON.parse((secondServer.database.raw.prepare('SELECT state_json FROM rooms WHERE id=?').get(started.roomId) as { state_json: string }).state_json) as TwentyFourState;
    expect(after.cards).toEqual(before.cards);
    expect(after.canonicalSolution).toBe(before.canonicalSolution);
    expect(after.round).toBe(before.round);
    expect(after.scores).toEqual(before.scores);
    const restoredRemainingMs = after.deadlineAtMs - Date.now();
    expect(restoredRemainingMs).toBeGreaterThan(12_000);
    expect(restoredRemainingMs).toBeLessThanOrEqual(15_500);
  });

  it('服务重启恢复窗口耗尽后结束权威状态并允许房间进入收尾', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'gamehall-restart-timeout-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'gamehall.sqlite');
    const firstServer = await startServer(databasePath);
    const started = await startTwoPlayerRoom(firstServer.url, 'gomoku');
    track(started.host, started.guest);
    await firstServer.close();

    const secondServer = await startServer(databasePath);
    secondServer.database.raw.prepare('UPDATE rooms SET restart_deadline_ms=? WHERE id=?').run(Date.now() - 1, started.roomId);
    const [lateHost, lateGuest] = track(
      await createPeer(secondServer.url, started.host.cookie),
      await createPeer(secondServer.url, started.guest.cookie),
    );
    await waitFor(() => lateHost.room?.status === 'finished' && lateGuest.room?.status === 'finished');
    const row = secondServer.database.raw.prepare('SELECT status, state_json, finish_reason FROM rooms WHERE id=?').get(started.roomId) as {
      status: string;
      state_json: string;
      finish_reason: string;
    };
    const state = JSON.parse(row.state_json) as GomokuState;
    expect(row).toMatchObject({ status: 'finished', finish_reason: 'restart_timeout' });
    expect(state.phase).toBe('finished');
    expect(state.result).toEqual({ type: 'draw' });
  });
});
