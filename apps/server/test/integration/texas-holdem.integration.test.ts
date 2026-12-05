import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observePokerTurn, texasHoldemBlinds, texasHoldemDefinition, type PokerDecision, type TexasHoldemState, type TexasHoldemView } from '@gamehall/game-core';
import type { CommandAck, PlayerSeat } from '@gamehall/protocol';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import { PokerEvaluator } from '../../src/poker-evaluator';
import { TEST_ORIGIN, createPeer, createRoom, gameAction, joinRoom, reconnectPeer, sendMessage, setReady, waitFor, type TestPeer } from '../helpers';

const servers: RunningGameHallServer[] = [];
const peers: TestPeer[] = [];

async function server(databasePath = ':memory:') {
  const running = await createGameHallServer({ databasePath, host: '127.0.0.1', port: 0, isProduction: false, isTest: true, publicOrigin: TEST_ORIGIN, allowedOrigins: new Set([TEST_ORIGIN]), webDistPath: path.resolve('test/missing-web-dist') }).start();
  servers.push(running);
  return running;
}

function setBot(who: TestPeer, roomId: string, expectedVersion: number, seat: PlayerSeat, level: 'easy' | 'normal' | 'hard' | null, commandId = randomUUID()): Promise<CommandAck> {
  return new Promise((resolve) => who.socket.emit('poker:bot:set', { roomId, expectedVersion, seat, level, commandId }, resolve));
}

function advice(who: TestPeer, roomId: string, expectedVersion: number, commandId = randomUUID()): Promise<CommandAck> {
  return new Promise((resolve) => who.socket.emit('poker:advice', { roomId, expectedVersion, commandId }, resolve));
}

function setAdvice(who: TestPeer, roomId: string, expectedVersion: number, enabled: boolean): Promise<CommandAck> {
  return new Promise((resolve) => who.socket.emit('poker:advice:set', { roomId, expectedVersion, commandId: randomUUID(), enabled }, resolve));
}

async function peer(running: RunningGameHallServer, cookie?: string) {
  const value = await createPeer(running.url, cookie);
  peers.push(value);
  return value;
}

function read(running: RunningGameHallServer, roomId: string) {
  const row = running.database.raw.prepare('SELECT version, state_json, state_schema_version, status FROM rooms WHERE id=?')
    .get(roomId) as { version: number; state_json: string; state_schema_version: number; status: string };
  return { ...row, state: JSON.parse(row.state_json) as TexasHoldemState };
}

function command(who: TestPeer, event: 'room:start' | 'room:reopen', roomId: string, expectedVersion: number): Promise<{ ok: boolean; version?: number; code?: string }> {
  return new Promise((resolve) => who.socket.emit(event, { roomId, expectedVersion, commandId: randomUUID() }, resolve));
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const peerItem of peers.splice(0)) peerItem.socket.disconnect();
  for (const running of servers.splice(0).reverse()) await running.close();
});

describe('Texas Hold’em real clients', () => {
  it.each([
    { name: 'new tournament', legacy: false, small: 15, big: 30 },
    { name: 'legacy fixed-blind room', legacy: true, small: 10, big: 20 },
  ])('keeps blind rules for a $name across hand eight, a server restart and reconnect', async ({ legacy, small, big }) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-poker-blinds-'));
    const databasePath = path.join(directory, 'poker.sqlite');
    let running = await server(databasePath);
    try {
      let players: TestPeer[] = await Promise.all([peer(running), peer(running)]);
      const created = await createRoom(players[0]!, '房主', 'texas-holdem');
      if (!created.ok || !created.roomId || !created.code) throw new Error('room creation failed');
      const { roomId } = created;
      expect(await joinRoom(players[1]!, '好友', created.code)).toMatchObject({ ok: true });
      expect(await setReady(players[1]!, roomId)).toMatchObject({ ok: true });
      await waitFor(() => players[0]!.room?.version === 2);
      expect(await command(players[0]!, 'room:start', roomId, 2)).toMatchObject({ ok: true });
      expect(read(running, roomId)).toMatchObject({ state_schema_version: 4, state: { blindSchedule: 'single-table-v1' } });

      for (let hand = 1; hand <= 8; hand += 1) {
        const active = read(running, roomId);
        expect(active.state).toMatchObject({ handNumber: hand, currentBet: 20, minRaise: 20 });
        expect(await gameAction(players[active.state.turn!]!, roomId, active.version, { type: 'fold' })).toMatchObject({ ok: true });
        const settled = read(running, roomId);
        expect(await gameAction(players[0]!, roomId, settled.version, { type: 'readyNextHand' })).toMatchObject({ ok: true });
        if (hand < 8) {
          expect(await gameAction(players[1]!, roomId, settled.version + 1, { type: 'readyNextHand' })).toMatchObject({ ok: true });
        }
      }
      if (legacy) {
        const old = read(running, roomId).state;
        delete old.blindSchedule;
        running.database.raw.prepare('UPDATE rooms SET state_json=?, state_schema_version=3 WHERE id=?').run(JSON.stringify(old), roomId);
      }
      const cookies = players.map((item) => item.cookie);
      await running.close();
      running = await server(databasePath);
      expect(read(running, roomId)).toMatchObject({ status: 'paused', state: { handNumber: 8, nextHandReadySeats: [0] } });
      players = await Promise.all(cookies.map((cookie) => peer(running, cookie)));
      await waitFor(() => players.every((item) => item.room?.status === 'active'));
      const restored = read(running, roomId);
      expect(restored.state.blindSchedule).toBe(legacy ? undefined : 'single-table-v1');
      expect(await gameAction(players[1]!, roomId, restored.version, { type: 'readyNextHand' })).toMatchObject({ ok: true });
      const raised = read(running, roomId);
      expect(raised.state).toMatchObject({ handNumber: 9, currentBet: big, minRaise: big, pot: small + big });
      expect(raised.state.players.find(({ seat }) => seat === raised.state.smallBlindSeat)?.streetCommitted).toBe(small);
      expect(raised.state.players.find(({ seat }) => seat === raised.state.bigBlindSeat)?.streetCommitted).toBe(big);
      expect(await gameAction(players[raised.state.turn!]!, roomId, raised.version, { type: 'call' })).toMatchObject({ ok: true });
      const called = read(running, roomId);
      expect(await gameAction(players[called.state.turn!]!, roomId, called.version, { type: 'check' })).toMatchObject({ ok: true });

      const guest = players[1]!;
      guest.socket.disconnect();
      await waitFor(() => read(running, roomId).status === 'paused');
      await reconnectPeer(guest);
      await waitFor(() => guest.room?.status === 'active' && guest.game?.version === guest.room.version
        && (guest.game?.view as TexasHoldemView | undefined)?.phase === 'flop');
      const view = guest.game!.view as TexasHoldemView;
      expect(view).toMatchObject({ handNumber: 9, currentBet: 0, minRaise: big, pot: 2 * big });
      expect(texasHoldemBlinds(view)).toEqual({ small, big, nextIncreaseHand: legacy ? null : 17 });
      expect(view.players.find(({ seat }) => seat === 0)?.holeCards).toBeNull();
      expect(view.players.find(({ seat }) => seat === 1)?.holeCards).toHaveLength(2);
    } finally {
      await running.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('uses the legal timeout fallback once and ignores late worker responses from both versions', async () => {
    const pending: Array<ReturnType<typeof Promise.withResolvers<PokerDecision | undefined>>> = [];
    const evaluator = vi.spyOn(PokerEvaluator.prototype, 'evaluate').mockImplementation(() => {
      const job = Promise.withResolvers<PokerDecision | undefined>();
      pending.push(job);
      return job.promise;
    });
    const running = await server();
    const host = await peer(running);
    const room = await createRoom(host, '房主', 'texas-holdem');
    if (!room.ok || !room.roomId) throw new Error('room creation failed');
    const { roomId } = room;
    expect(await setBot(host, roomId, 0, 1, 'normal')).toMatchObject({ ok: true });
    expect(await command(host, 'room:start', roomId, 1)).toMatchObject({ ok: true });
    const initial = read(running, roomId);
    if (initial.state.turn === 0) expect(await gameAction(host, roomId, initial.version, { type: 'call' })).toMatchObject({ ok: true });
    const before = read(running, roomId);
    const view = observePokerTurn(texasHoldemDefinition.viewFor(before.state, 1, 0));
    expect(view).not.toBeNull();
    const fallback = view!.options.includes('check') ? 'check' : 'fold';
    const alternative = fallback === 'check' ? 'fold' : 'call';
    expect(view!.options).toContain(alternative);
    const lateDecision: PokerDecision = { action: { type: alternative }, equity: .6, potOdds: .2, samples: 160, reason: '迟到结果', pots: 1 };
    await waitFor(() => pending.length === 1);
    running.roomService.emitSnapshots(roomId);
    running.roomService.emitSnapshots(roomId);
    expect(evaluator).toHaveBeenCalledTimes(1);

    host.socket.disconnect();
    await waitFor(() => read(running, roomId).status === 'paused');
    pending[0]!.resolve(lateDecision);
    expect(read(running, roomId).state.actionSequence).toBe(before.state.actionSequence);
    await reconnectPeer(host);
    await waitFor(() => pending.length === 2);
    running.roomService.emitSnapshots(roomId);
    expect(evaluator).toHaveBeenCalledTimes(2);
    await waitFor(() => read(running, roomId).state.actionSequence > before.state.actionSequence);
    const action = read(running, roomId).state.actionHistory.find(({ sequence }) => sequence === before.state.actionSequence + 1);
    expect(action).toMatchObject({ actor: 1, action: { type: fallback } });
    pending[1]!.resolve(lateDecision);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const bettingActions = read(running, roomId).state.actionHistory.filter((event) =>
      event.sequence > before.state.actionSequence && event.actor === 1 && event.street === before.state.phase && event.action.type !== 'readyNextHand');
    expect(bettingActions).toEqual([action]);
  });

  it('allows an advice failure to be retried without changing or blocking the human turn', async () => {
    vi.spyOn(PokerEvaluator.prototype, 'evaluate').mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      action: { type: 'call' }, equity: .6, potOdds: .2, samples: 320, reason: '估算份额较高。', pots: 1,
    });
    const running = await server();
    const [host, guest] = await Promise.all([peer(running), peer(running)]);
    const room = await createRoom(host, '房主', 'texas-holdem');
    if (!room.ok || !room.roomId || !room.code) throw new Error('room creation failed');
    expect(await joinRoom(guest, '好友', room.code)).toMatchObject({ ok: true });
    expect(await setAdvice(host, room.roomId, 1, true)).toMatchObject({ ok: true });
    expect(await setReady(guest, room.roomId)).toMatchObject({ ok: true });
    expect(await command(host, 'room:start', room.roomId, 3)).toMatchObject({ ok: true });
    const current = read(running, room.roomId);
    const actor = current.state.turn === 0 ? host : guest;
    const requestId = randomUUID();
    expect(await advice(actor, room.roomId, current.version, requestId)).toMatchObject({ ok: false, error: { code: 'ADVICE_UNAVAILABLE', retryable: true } });
    expect(await advice(actor, room.roomId, current.version, requestId)).toMatchObject({ ok: true, pokerAdvice: { action: { type: 'call' } } });
    expect(read(running, room.roomId).version).toBe(current.version);
    expect(await gameAction(actor, room.roomId, current.version, { type: 'call' })).toMatchObject({ ok: true, version: current.version + 1 });
  });
  it('keeps computer seats separate, applies host settings once and advises only the acting member', async () => {
    const running = await server();
    const [host, guest, outsider] = await Promise.all([peer(running), peer(running), peer(running)]);
    const room = await createRoom(host, '房主', 'texas-holdem');
    if (!room.ok || !room.roomId || !room.code) throw new Error('room creation failed');
    const { roomId, code } = room;
    expect(await setBot(host, roomId, 0, 0, 'hard')).toMatchObject({ ok: false, error: { code: 'SEAT_OCCUPIED' } });
    const commandId = randomUUID();
    const added = await setBot(host, roomId, 0, 1, 'easy', commandId);
    expect(added).toMatchObject({ ok: true, version: 1 });
    expect(await setBot(host, roomId, 0, 1, 'easy', commandId)).toEqual(added);
    expect(await setBot(host, roomId, 0, 2, 'normal')).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    expect(await setBot(host, roomId, 1, 2, 'normal')).toMatchObject({ ok: true, version: 2 });
    expect(await setBot(host, roomId, 2, 3, 'hard')).toMatchObject({ ok: true, version: 3 });
    let version = 3;
    for (const seat of [4, 5, 6, 7] as const) {
      expect(await setBot(host, roomId, version, seat, 'normal')).toMatchObject({ ok: true, version: ++version });
    }
    expect(await joinRoom(guest, '真人', code)).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
    for (const seat of [2, 4, 5, 6, 7] as const) {
      expect(await setBot(host, roomId, version, seat, null)).toMatchObject({ ok: true, version: ++version });
    }
    expect(await joinRoom(guest, '真人', code)).toMatchObject({ ok: true, version: ++version });
    await waitFor(() => guest.room?.version === version);
    expect(guest.room?.mySeat).toBe(2);
    expect(guest.room?.botSeats).toEqual([{ seat: 1, level: 'easy' }, { seat: 3, level: 'hard' }]);
    expect(guest.room?.members.map(({ seat }) => seat)).toEqual([0, 2]);
    expect(await setBot(guest, roomId, version, 1, 'hard')).toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });
    expect(await setAdvice(guest, roomId, version, true)).toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });
    expect(await advice(host, roomId, version)).toMatchObject({ ok: false, error: { code: 'ADVICE_DISABLED' } });
    expect(await setAdvice(host, roomId, version, true)).toMatchObject({ ok: true, version: ++version });
    await waitFor(() => guest.room?.version === version);
    expect(guest.room?.pokerAdviceEnabled).toBe(true);
    expect(await setReady(guest, roomId)).toMatchObject({ ok: true, version: ++version });
    expect(await command(host, 'room:start', roomId, version)).toMatchObject({ ok: true, version: ++version });
    expect(await setBot(host, roomId, version, 1, null)).toMatchObject({ ok: false, error: { code: 'ROOM_ALREADY_STARTED' } });
    await waitFor(() => [0, 2].includes(read(running, roomId).state.turn ?? -1));
    const current = read(running, roomId);
    const actor = current.state.turn === 0 ? host : guest;
    const other = actor === host ? guest : host;
    expect(await advice(outsider, roomId, current.version)).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
    expect(await advice(other, roomId, current.version)).toMatchObject({ ok: false, error: { code: 'NOT_YOUR_TURN' } });
    const adviceId = randomUUID();
    const [first, repeated] = await Promise.all([advice(actor, roomId, current.version, adviceId), advice(actor, roomId, current.version, adviceId)]);
    if (!first.ok) throw new Error(`${first.error.code}: ${first.error.message}`);
    expect(first).toMatchObject({ ok: true, version: current.version, pokerAdvice: { action: { type: expect.any(String) }, samples: 320 } });
    expect(repeated).toEqual(first);
    expect(read(running, roomId).version).toBe(current.version);
    expect(other.game).not.toHaveProperty('pokerAdvice');
    expect(await setAdvice(host, roomId, current.version, false)).toMatchObject({ ok: false, error: { code: 'ROOM_ALREADY_STARTED' } });
    expect(read(running, roomId).version).toBe(current.version);
  });

  it('invalidates pending bot turns on disconnect and restart, and prepares only the bot between hands', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-poker-bot-'));
    const databasePath = path.join(directory, 'poker.sqlite');
    let running = await server(databasePath);
    let host = await peer(running);
    try {
      const room = await createRoom(host, '房主', 'texas-holdem');
      if (!room.ok || !room.roomId) throw new Error('room creation failed');
      const { roomId } = room;
      expect(await setBot(host, roomId, 0, 7, 'normal')).toMatchObject({ ok: true, version: 1 });
      expect(await command(host, 'room:start', roomId, 1)).toMatchObject({ ok: true });
      const initial = read(running, roomId);
      if (initial.state.turn === 0) expect(await gameAction(host, roomId, initial.version, { type: 'call' })).toMatchObject({ ok: true });
      const pending = read(running, roomId);
      expect(pending.state.turn).toBe(7);
      host.socket.disconnect();
      await waitFor(() => read(running, roomId).status === 'paused');
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      expect(read(running, roomId).state.actionSequence).toBe(pending.state.actionSequence);
      await reconnectPeer(host);
      await waitFor(() => read(running, roomId).status === 'active');
      const cookie = host.cookie;
      await running.close();
      running = await server(databasePath);
      expect(read(running, roomId).status).toBe('paused');
      expect(read(running, roomId).state.actionSequence).toBe(pending.state.actionSequence);
      host = await createPeer(running.url, cookie);
      peers.push(host);
      await waitFor(() => read(running, roomId).state.actionSequence === pending.state.actionSequence + 1);
      expect(host.room?.botSeats).toEqual([{ seat: 7, level: 'normal' }]);
      await waitFor(() => {
        const { state } = read(running, roomId);
        return state.turn === 0 || state.phase === 'hand-complete';
      });
      let current = read(running, roomId);
      if (current.state.turn === 0) expect(await gameAction(host, roomId, current.version, { type: 'fold' })).toMatchObject({ ok: true });
      await waitFor(() => read(running, roomId).state.nextHandReadySeats.includes(7));
      current = read(running, roomId);
      expect(current.state.phase).toBe('hand-complete');
      expect(current.state.nextHandReadySeats).toEqual([7]);
      expect(await gameAction(host, roomId, current.version, { type: 'readyNextHand' })).toMatchObject({ ok: true });
      expect(read(running, roomId).state.handNumber).toBe(2);
    } finally {
      host.socket.disconnect();
      await running.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('fills all eight human seats, rejects a ninth peer and keeps the room active between hands', async () => {
    const running = await server();
    const players = await Promise.all(Array.from({ length: 8 }, () => peer(running)));
    const created = await createRoom(players[0]!, '庄家', 'texas-holdem');
    expect(created).toMatchObject({ ok: true });
    if (!created.ok || !created.roomId || !created.code) return;
    const { roomId, code } = created;
    for (let index = 1; index < players.length; index += 1) expect(await joinRoom(players[index]!, `玩家${index}`, code)).toMatchObject({ ok: true });
    const outsider = await peer(running);
    expect(await joinRoom(outsider, '第九人', code)).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
    await waitFor(() => players[7]!.room?.mySeat === 7);
    expect(await sendMessage(players[7]!, roomId, '八号座位就绪')).toMatchObject({ ok: true });
    await waitFor(() => players[0]!.messages.some(({ seat, content }) => seat === 7 && content === '八号座位就绪'));
    for (const player of players.slice(1)) expect(await setReady(player, roomId)).toMatchObject({ ok: true });
    expect(await command(players[0]!, 'room:start', roomId, read(running, roomId).version)).toMatchObject({ ok: true });
    await waitFor(() => players.every((player) => player.room?.status === 'active' && player.game !== null));

    const initial = read(running, roomId);
    expect(initial.state.players).toHaveLength(8);
    for (const player of players) {
      const view = player.game!.view as TexasHoldemView;
      expect(view.players.find((item) => item.seat === view.mySeat)?.holeCards).toHaveLength(2);
      expect(view.players.filter((item) => item.seat !== view.mySeat).every((item) => item.holeCards === null)).toBe(true);
    }

    const bySeat = new Map(players.map((player) => [player.room!.mySeat, player]));
    const firstActor = bySeat.get(initial.state.turn!);
    if (!firstActor) throw new Error('first actor not found');
    const actionId = randomUUID();
    const firstFold = await gameAction(firstActor, roomId, initial.version, { type: 'fold' }, actionId);
    expect(firstFold).toMatchObject({ ok: true });
    expect(await gameAction(firstActor, roomId, initial.version, { type: 'fold' }, actionId)).toEqual(firstFold);
    expect(await gameAction(firstActor, roomId, initial.version, { type: 'fold' })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });

    for (let turn = 0; turn < players.length - 1; turn += 1) {
      const current = read(running, roomId);
      if (current.state.phase === 'hand-complete') break;
      const actor = bySeat.get(current.state.turn!);
      if (!actor) throw new Error('next actor not found');
      expect(await gameAction(actor, roomId, current.version, { type: 'fold' })).toMatchObject({ ok: true });
    }
    await waitFor(() => players.every((player) => player.room?.status === 'active'));
    const completedHand = read(running, roomId);
    expect(completedHand.state.phase).toBe('hand-complete');
    expect(completedHand.state.result).toBeNull();
    expect(completedHand.state.lastHandResult).toMatchObject({ reason: 'fold' });

    for (const player of players) {
      const current = read(running, roomId);
      expect(await gameAction(player, roomId, current.version, { type: 'readyNextHand' })).toMatchObject({ ok: true });
    }
    await waitFor(() => players.every((player) => (player.game?.view as TexasHoldemView | undefined)?.handNumber === 2));
    const secondHand = read(running, roomId);
    expect(secondHand.status).toBe('active');
    expect(secondHand.state.phase).toBe('preflop');
    expect(secondHand.state.dealerSeat).not.toBe(initial.state.dealerSeat);
    expect(secondHand.state.players.reduce((sum, player) => sum + player.stack + player.totalCommitted, 0)).toBe(8_000);

    const loserSeat = secondHand.state.turn!;
    const winnerSeat = secondHand.state.players.find((player) => player.seat !== loserSeat)!.seat;
    const forced = {
      ...secondHand.state,
      players: secondHand.state.players.map((player) => player.seat === winnerSeat
        ? { ...player, stack: 1_000, eliminated: false, folded: false, allIn: false }
        : player.seat === loserSeat
          ? { ...player, stack: 0, eliminated: false, folded: false, allIn: false }
          : { ...player, stack: 0, eliminated: true, folded: true, allIn: false }),
      turn: loserSeat,
    };
    running.database.raw.prepare('UPDATE rooms SET state_json=? WHERE id=?').run(JSON.stringify(forced), roomId);
    expect(await gameAction(bySeat.get(loserSeat)!, roomId, secondHand.version, { type: 'fold' })).toMatchObject({ ok: true });
    await waitFor(() => players.every((player) => player.room?.status === 'finished'));
    expect(read(running, roomId).state.result).toMatchObject({ type: 'completed', winner: winnerSeat });

    const finishedVersion = read(running, roomId).version;
    expect(await command(players[0]!, 'room:reopen', roomId, finishedVersion)).toMatchObject({ ok: true, code });
    await waitFor(() => players[0]!.room?.status === 'waiting');
    expect(read(running, roomId).state_json).toBeNull();
  });
});
