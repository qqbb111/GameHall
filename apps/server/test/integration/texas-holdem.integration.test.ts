import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTexasHoldemState, observePokerTurn, texasHoldemBlinds, texasHoldemDefinition, type PokerDecision, type TexasHoldemState, type TexasHoldemView } from '@gamehall/game-core';
import type { CommandAck, PlayerSeat, PokerRestartCommand } from '@gamehall/protocol';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import { PokerEvaluator } from '../../src/poker-evaluator';
import { TEST_ORIGIN, createPeer, createRoom, gameAction, joinRoom, leaveRoom, reconnectPeer, sendMessage, setReady, waitFor, type TestPeer } from '../helpers';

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
  const row = running.database.raw.prepare('SELECT version, round_no, state_json, state_schema_version, status, cleanup_at_ms, poker_restart_json FROM rooms WHERE id=?')
    .get(roomId) as { version: number; round_no: number; state_json: string; state_schema_version: number; status: string; cleanup_at_ms: number; poker_restart_json: string | null };
  return { ...row, state: JSON.parse(row.state_json) as TexasHoldemState };
}

function command(who: TestPeer, event: 'room:start' | 'room:reopen', roomId: string, expectedVersion: number): Promise<{ ok: boolean; version?: number; code?: string }> {
  return new Promise((resolve) => who.socket.emit(event, { roomId, expectedVersion, commandId: randomUUID() }, resolve));
}

function vote(who: TestPeer, roomId: string, expectedVersion: number, choice: { action: 'propose'; round: number }
  | { action: 'approve' | 'reject' | 'cancel'; proposalId: string }, commandId = randomUUID()): Promise<CommandAck> {
  const payload: PokerRestartCommand = { ...choice, roomId, expectedVersion, commandId };
  return new Promise((resolve) => who.socket.emit('poker:restart', payload, resolve));
}

async function createRestartTable(running: RunningGameHallServer, humanCount: number) {
  const players = await Promise.all(Array.from({ length: humanCount }, () => peer(running)));
  const host = players[0]!;
  const room = await createRoom(host, '房主', 'texas-holdem');
  if (!room.ok || !room.roomId || !room.code) throw new Error('room creation failed');
  const { roomId, code } = room;
  for (const [index, guest] of players.slice(1).entries()) {
    expect(await joinRoom(guest, `好友${index + 1}`, code)).toMatchObject({ ok: true });
    expect(await setReady(guest, roomId)).toMatchObject({ ok: true });
  }
  expect(await setBot(host, roomId, read(running, roomId).version, 6, 'easy')).toMatchObject({ ok: true });
  expect(await setBot(host, roomId, read(running, roomId).version, 7, 'hard')).toMatchObject({ ok: true });
  expect(await setAdvice(host, roomId, read(running, roomId).version, true)).toMatchObject({ ok: true });
  expect(await command(host, 'room:start', roomId, read(running, roomId).version)).toMatchObject({ ok: true });
  return { host, players, roomId, code };
}

function seedComputerHand(running: RunningGameHallServer, roomId: string, finishOnFold = false) {
  const room = read(running, roomId);
  const previous = room.state;
  const computers = createTexasHoldemState({ seats: [6, 7], dealerSeat: 6, rng: () => .21 });
  const humans = previous.players.filter(({ seat }) => seat < 6).map((player) => ({
    ...player, stack: 0, folded: true, eliminated: true, allIn: false, streetCommitted: 0, totalCommitted: 0, holeCards: [],
  }));
  computers.players[1]!.stack += humans.length * 1_000;
  if (finishOnFold) {
    computers.players[1]!.stack += computers.players[0]!.stack;
    computers.players[0]!.stack = 0;
  }
  const state: TexasHoldemState = { ...computers, handNumber: 2, players: [...humans, ...computers.players] };
  running.database.raw.prepare('UPDATE rooms SET state_json=? WHERE id=?').run(JSON.stringify(state), roomId);
  return { version: room.version, round: room.round_no, state };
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

describe('same-room Texas Hold’em restart vote', () => {
  it('requires eliminated humans, preserves a scheduled bot turn and returns on the final concurrent approval', async () => {
    const evaluate = vi.spyOn(PokerEvaluator.prototype, 'evaluate').mockResolvedValue(undefined);
    const running = await server();
    const { host, players: [, first, last], roomId, code } = await createRestartTable(running, 3);
    const outsider = await peer(running);
    const current = read(running, roomId);
    const propose = { action: 'propose', round: current.round_no } as const;
    expect(await vote(host, roomId, current.version, propose)).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_UNAVAILABLE' } });
    expect(await vote(first!, roomId, current.version, propose)).toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });
    expect(await vote(outsider, roomId, current.version, propose)).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
    const otherRoom = await createRoom(outsider, '棋手', 'gomoku');
    if (!otherRoom.ok || !otherRoom.roomId) throw new Error('room creation failed');
    expect(await vote(outsider, otherRoom.roomId, 0, propose)).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_UNAVAILABLE' } });

    const seed = seedComputerHand(running, roomId);
    const allIn = { ...seed.state, players: seed.state.players.map((player) =>
      player.seat === 0 ? { ...player, eliminated: false, allIn: true, folded: false } : player) };
    running.database.raw.prepare('UPDATE rooms SET state_json=? WHERE id=?').run(JSON.stringify(allIn), roomId);
    expect(await vote(host, roomId, seed.version, propose)).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_UNAVAILABLE' } });
    running.database.raw.prepare('UPDATE rooms SET state_json=? WHERE id=?').run(JSON.stringify(seed.state), roomId);
    expect(await first!.socket.emitWithAck('room:return-to-waiting', {
      roomId, expectedVersion: seed.version, commandId: randomUUID(),
    })).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_VOTE_REQUIRED' } });
    evaluate.mockClear();
    running.roomService.emitSnapshots(roomId);
    await waitFor(() => evaluate.mock.calls.length > 0);
    expect(await vote(host, roomId, seed.version, propose)).toMatchObject({ ok: true, version: seed.version + 1 });
    await waitFor(() => Boolean(first!.room?.pokerRestart?.proposal));
    const proposal = first!.room!.pokerRestart!.proposal!;
    expect(proposal.approvals).toEqual([0]);
    const firstChoice = { action: 'approve', proposalId: proposal.id } as const;
    const approvalId = randomUUID();
    const choice = await vote(first!, roomId, seed.version, firstChoice, approvalId);
    expect(choice).toMatchObject({ ok: true });
    expect(await vote(first!, roomId, seed.version, firstChoice, approvalId)).toEqual(choice);
    expect(await vote(first!, roomId, seed.version, { ...firstChoice, action: 'reject' }, approvalId))
      .toMatchObject({ ok: false, error: { code: 'COMMAND_ID_REUSED' } });
    expect(await vote(first!, roomId, seed.version, { ...firstChoice, action: 'cancel' }))
      .toMatchObject({ ok: false, error: { code: 'HOST_ONLY' } });

    await waitFor(() => read(running, roomId).state.actionSequence > 0);
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(read(running, roomId).state.actionHistory[0]).toMatchObject({ actor: 6, action: { type: 'fold' } });
    expect(host.room?.pokerRestart?.proposal?.approvals).toEqual([0, 1]);
    const lastId = randomUUID();
    const result = await Promise.all([
      vote(last!, roomId, seed.version, firstChoice, lastId),
      vote(last!, roomId, seed.version, firstChoice, lastId),
      vote(last!, roomId, seed.version, firstChoice),
    ]);
    expect(result[0]).toMatchObject({ ok: true, roomId, code });
    expect(result[1]).toEqual(result[0]);
    expect(result[2]).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
    await waitFor(() => [host, first, last].every((player) => player?.room?.status === 'waiting'));
    expect(read(running, roomId)).toMatchObject({ status: 'waiting', state_json: null, poker_restart_json: null });
    expect(host.room).toMatchObject({
      code, pokerAdviceEnabled: true, botSeats: [{ seat: 6, level: 'easy' }, { seat: 7, level: 'hard' }],
      members: [{ seat: 0, ready: false }, { seat: 1, ready: false }, { seat: 2, ready: false }],
    });
    expect(host.room?.pokerRestart).toBeUndefined();

    const waitingVersion = read(running, roomId).version;
    expect(await command(host, 'room:start', roomId, waitingVersion)).toMatchObject({ ok: false, error: { code: 'PLAYERS_NOT_READY' } });
    for (const guest of [first!, last!]) expect(await setReady(guest, roomId)).toMatchObject({ ok: true });
    expect(await command(host, 'room:start', roomId, read(running, roomId).version)).toMatchObject({ ok: true });
    expect(read(running, roomId).round_no).toBe(seed.round + 1);
    expect(await vote(last!, roomId, seed.version, firstChoice)).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
    expect(await vote(host, roomId, seed.version, propose)).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
  });

  it('lets a guest reject, lets the host cancel, and immediately returns for a single human', async () => {
    const running = await server();
    const { host, players: [, guest], roomId } = await createRestartTable(running, 2);
    const { version, round } = seedComputerHand(running, roomId);
    const propose = { action: 'propose', round } as const;
    expect(await vote(host, roomId, version, propose)).toMatchObject({ ok: true });
    await waitFor(() => Boolean(guest!.room?.pokerRestart?.proposal));
    const firstId = guest!.room!.pokerRestart!.proposal!.id;
    expect(await vote(guest!, roomId, version, { action: 'reject', proposalId: firstId })).toMatchObject({ ok: true });
    await waitFor(() => host.room?.pokerRestart?.notice === 'declined');
    expect(host.room?.pokerRestart?.proposal).toBeNull();
    expect(await vote(host, roomId, version, propose)).toMatchObject({ ok: true });
    await waitFor(() => Boolean(host.room?.pokerRestart?.proposal));
    const secondId = host.room!.pokerRestart!.proposal!.id;
    expect(secondId).not.toBe(firstId);
    expect(await vote(guest!, roomId, version, { action: 'approve', proposalId: firstId })).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
    expect(await vote(host, roomId, version, { action: 'cancel', proposalId: secondId })).toMatchObject({ ok: true });
    await waitFor(() => guest!.room?.pokerRestart?.notice === 'cancelled');

    const solo = await createRestartTable(running, 1);
    const only = seedComputerHand(running, solo.roomId);
    expect(await vote(solo.host, solo.roomId, only.version, { action: 'propose', round: only.round })).toMatchObject({ ok: true, code: solo.code });
    expect(read(running, solo.roomId)).toMatchObject({ status: 'waiting', state_json: null, poker_restart_json: null });
  });

  it('keeps the vote through pause and restart, then clears it when a member leaves', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-poker-restart-vote-'));
    const file = path.join(directory, 'vote.sqlite');
    let running = await server(file);
    try {
      const { host, players: [, first, last], roomId } = await createRestartTable(running, 3);
      const { version, round } = seedComputerHand(running, roomId);
      expect(await vote(host, roomId, version, { action: 'propose', round })).toMatchObject({ ok: true });
      await waitFor(() => Boolean(first!.room?.pokerRestart?.proposal));
      const { id } = first!.room!.pokerRestart!.proposal!;
      expect(await vote(first!, roomId, version, { action: 'approve', proposalId: id })).toMatchObject({ ok: true });
      first!.socket.disconnect();
      await waitFor(() => host.room?.status === 'paused');
      expect(host.room?.pokerRestart?.proposal).toEqual({ id, approvals: [0, 1] });
      expect(await vote(last!, roomId, version, { action: 'approve', proposalId: id })).toMatchObject({ ok: false, error: { code: 'ROOM_PAUSED' } });
      await running.close();
      servers.splice(servers.indexOf(running), 1);
      running = await server(file);
      const [newHost, newFirst, newLast] = await Promise.all([host, first!, last!].map((player) => peer(running, player.cookie)));
      await waitFor(() => newHost?.room?.status === 'active' && newLast?.room?.pokerRestart?.proposal?.id === id);
      expect(newFirst?.room?.pokerRestart?.proposal).toEqual({ id, approvals: [0, 1] });
      expect(await leaveRoom(newHost!, roomId)).toMatchObject({ ok: true });
      await waitFor(() => newFirst?.room?.status === 'finished');
      expect(newFirst?.room?.hostSeat).toBe(1);
      expect(newFirst?.room?.pokerRestart).toBeUndefined();
      expect(read(running, roomId).poker_restart_json).toBeNull();
      expect(await vote(newLast!, roomId, version, { action: 'approve', proposalId: id })).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
    } finally {
      const index = servers.indexOf(running);
      if (index >= 0) { servers.splice(index, 1); await running.close(); }
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('keeps an unfinished vote past normal finished-room cleanup and lets a reconnecting member approve', async () => {
    vi.spyOn(PokerEvaluator.prototype, 'evaluate').mockResolvedValue(undefined);
    const running = await server();
    const { host, players: [, guest], roomId, code } = await createRestartTable(running, 2);
    const { version, round } = seedComputerHand(running, roomId, true);
    expect(await vote(host, roomId, version, { action: 'propose', round })).toMatchObject({ ok: true });
    await waitFor(() => guest?.room?.status === 'finished');
    expect(read(running, roomId).state.result).toMatchObject({ type: 'completed', winner: 7 });
    const proposal = guest!.room!.pokerRestart!.proposal!;
    expect(proposal.approvals).toEqual([0]);
    expect(await command(host, 'room:reopen', roomId, read(running, roomId).version))
      .toMatchObject({ ok: false, error: { code: 'POKER_RESTART_VOTE_REQUIRED' } });
    expect(await guest!.socket.emitWithAck('room:return-to-waiting', {
      roomId, expectedVersion: read(running, roomId).version, commandId: randomUUID(),
    })).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_VOTE_REQUIRED' } });

    const expiredAt = Date.now() - 1;
    running.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(expiredAt, roomId);
    running.roomService.sweep();
    expect(read(running, roomId)).toMatchObject({ status: 'finished', cleanup_at_ms: expiredAt });
    expect(await createRoom(guest!, '好友', 'gomoku')).toMatchObject({ ok: false, error: { code: 'ALREADY_IN_ROOM' } });
    host.socket.disconnect();
    await waitFor(() => guest?.room?.members[0]?.online === false);
    expect(guest?.room).toMatchObject({ hostSeat: 0, pokerRestart: { proposal } });
    guest!.socket.disconnect();
    const restoredGuest = await peer(running, guest!.cookie);
    expect(restoredGuest.session.reconnectableRoomCode).toBe(code);
    await waitFor(() => restoredGuest.room?.roomId === roomId);
    expect(restoredGuest.room).toMatchObject({ status: 'finished', hostSeat: 0, pokerRestart: { proposal } });
    expect(await vote(restoredGuest, roomId, version, { action: 'approve', proposalId: proposal.id })).toMatchObject({ ok: true, code });
    await waitFor(() => restoredGuest.room?.status === 'waiting');
    expect(restoredGuest.room?.members).toMatchObject([{ seat: 0, ready: false, online: false }, { seat: 1, ready: false, online: true }]);
    await reconnectPeer(host);
    await waitFor(() => host.room?.status === 'waiting' && host.room.members.every(({ online }) => online));
    expect(host.room?.code).toBe(code);
  });

  it.each(['reject', 'cancel'] as const)('restores finished-room cleanup and releases membership after %s', async (action) => {
    vi.spyOn(PokerEvaluator.prototype, 'evaluate').mockResolvedValue(undefined);
    const running = await server();
    const { host, players: [, guest], roomId } = await createRestartTable(running, 2);
    const { version, round } = seedComputerHand(running, roomId, true);
    expect(await vote(host, roomId, version, { action: 'propose', round })).toMatchObject({ ok: true });
    await waitFor(() => host.room?.status === 'finished');
    const proposalId = host.room!.pokerRestart!.proposal!.id;
    const expiredAt = Date.now() - 1;
    running.database.raw.prepare('UPDATE rooms SET cleanup_at_ms=? WHERE id=?').run(expiredAt, roomId);

    const voter = action === 'reject' ? guest! : host;
    const before = Date.now();
    expect(await vote(voter, roomId, version, { action, proposalId })).toMatchObject({ ok: true });
    const finished = read(running, roomId);
    expect(finished.cleanup_at_ms).toBeGreaterThanOrEqual(before + 30 * 60_000);
    running.roomService.sweep();
    expect(read(running, roomId).status).toBe('finished');
    expect(await createRoom(voter, '新一局', 'gomoku')).toMatchObject({ ok: true });
    running.roomService.sweep(finished.cleanup_at_ms + 1);
    expect(running.database.raw.prepare('SELECT id FROM rooms WHERE id=?').get(roomId)).toBeUndefined();
  });

  it('clears a pending vote when the disconnect grace period ends', async () => {
    const running = await server();
    const { host, players: [, guest], roomId } = await createRestartTable(running, 2);
    const { version, round } = seedComputerHand(running, roomId);
    expect(await vote(host, roomId, version, { action: 'propose', round })).toMatchObject({ ok: true });
    await waitFor(() => Boolean(host.room?.pokerRestart?.proposal));
    const proposalId = host.room!.pokerRestart!.proposal!.id;
    guest!.socket.disconnect();
    await waitFor(() => host.room?.status === 'paused');
    running.roomService.sweep(Date.now() + 61_000);
    await waitFor(() => host.room?.status === 'finished');
    expect(read(running, roomId)).toMatchObject({ state: { result: { type: 'aborted', reason: 'disconnect' } }, poker_restart_json: null });
    expect(host.room?.pokerRestart).toBeUndefined();
    expect(await vote(host, roomId, version, { action: 'cancel', proposalId })).toMatchObject({ ok: false, error: { code: 'POKER_RESTART_STALE' } });
  });
});
