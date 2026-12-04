import { afterEach, expect, it } from 'vitest';
import type { GomokuState } from '@gamehall/game-core';
import type { SessionResponse } from '@gamehall/protocol';
import { createGameHallServer, type RunningGameHallServer } from '../../src/server';
import { createPeer, gameAction, startTwoPlayerRoom, TEST_ORIGIN, type TestPeer } from '../helpers';

let server: RunningGameHallServer | undefined;
const peers: TestPeer[] = [];
afterEach(async () => {
  for (const peer of peers.splice(0)) peer.socket.disconnect();
  await server?.close();
});

it('returns Rapfi odds for member-visible live and historical positions without a client-supplied board', async () => {
  server = await createGameHallServer({
    databasePath: ':memory:', host: '127.0.0.1', port: 0, isProduction: false, isTest: true,
    publicOrigin: TEST_ORIGIN, allowedOrigins: new Set([TEST_ORIGIN]), webDistPath: 'missing-web-dist',
  }).start();
  const { host, guest, roomId } = await startTwoPlayerRoom(server.url, 'gomoku');
  peers.push(host, guest);
  const outsider = await createPeer(server.url);
  peers.push(outsider);
  const url = `${server.url}/api/rooms/${roomId}/gomoku/odds`;
  const get = (peer: TestPeer, query = '') => fetch(url + query, { headers: { Cookie: peer.cookie } });
  expect((await fetch(url)).status).toBe(401);
  expect((await get(outsider)).status).toBe(404);
  expect((await get(host, '?ply=226')).status).toBe(400);
  expect((await get(host, '?board=arbitrary')).status).toBe(400);
  expect((await get(host, '?ply=1')).status).toBe(409);

  const opening = { position: '.'.repeat(225), rates: { black: .7559, white: .0426, draw: .2015 } };
  const results = await Promise.all([get(host), get(guest, '?ply=0')]);
  for (const response of results) {
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toEqual(opening);
  }
  const blackPlayer = (host.game!.view as GomokuState).blackPlayer;
  const [black, white] = blackPlayer === 0 ? [host, guest] : [guest, host];
  const moved = await gameAction(black, roomId, host.room!.version, { type: 'place', row: 7, col: 7 });
  if (!moved.ok) throw new Error(moved.error.code);
  const center = '.'.repeat(112) + 'b' + '.'.repeat(112);
  expect(await (await get(white)).json()).toEqual({ position: center, rates: { black: .7204, white: .0677, draw: .2119 } });
  expect(await (await get(white, '?ply=0')).json()).toEqual(opening);
  expect(await gameAction(white, roomId, moved.version!, { type: 'resign' })).toMatchObject({ ok: true });
  // A resignation ends the game on a board that already has a cached nonterminal estimate.
  expect(await (await get(black)).json()).toEqual({ position: center, finished: true, rates: { black: 1, white: 0, draw: 0 } });
});

it('evaluates a guest practice transcript without a room, validating origin, session and bounded legal moves', async () => {
  server = await createGameHallServer({
    databasePath: ':memory:', host: '127.0.0.1', port: 0, isProduction: false, isTest: true,
    publicOrigin: TEST_ORIGIN, allowedOrigins: new Set([TEST_ORIGIN]), webDistPath: 'missing-web-dist',
  }).start();
  const session = await fetch(`${server.url}/api/session`, { method: 'POST' });
  const { socketProof } = await session.json() as SessionResponse;
  const cookie = session.headers.getSetCookie()[0]!.split(';', 1)[0]!;
  const url = `${server.url}/api/practice/gomoku/odds`;
  const post = (body: string, headers: Record<string, string> = {}) => fetch(url, {
    method: 'POST', body, headers: { 'Content-Type': 'application/json', ...headers },
  });
  const proof = { Cookie: cookie, 'x-gamehall-socket-proof': socketProof };
  const body = JSON.stringify({ moves: [{ row: 7, col: 7 }] });
  const noCookie = await post(body, { Origin: TEST_ORIGIN });
  expect(noCookie.status).toBe(401);
  expect(await noCookie.json()).toEqual({ error: 'SESSION_REQUIRED' });
  expect((await post(body, { Cookie: cookie })).status).toBe(401);
  expect((await post(body, { ...proof, 'x-gamehall-socket-proof': '0'.repeat(43) })).status).toBe(401);
  const badOrigin = await post(body, { ...proof, Origin: 'https://other.test' });
  expect(badOrigin.status).toBe(403);
  expect(await badOrigin.json()).toEqual({ error: 'ORIGIN_NOT_ALLOWED' });

  const browser = await post(body, { Cookie: cookie, Origin: TEST_ORIGIN });
  const center = '.'.repeat(112) + 'b' + '.'.repeat(112);
  expect(browser.status).toBe(200);
  expect(browser.headers.get('Cache-Control')).toContain('no-store');
  expect(await browser.json()).toEqual({ position: center, rates: { black: .7204, white: .0677, draw: .2119 } });
  const winningMoves = [0, 1, 2, 3].flatMap(col => [{ row: 7, col }, { row: 8, col }]);
  winningMoves.push({ row: 7, col: 4 });
  const terminal = await post(JSON.stringify({ moves: winningMoves }), proof);
  expect(terminal.status).toBe(200);
  expect(await terminal.json()).toEqual({
    position: '.'.repeat(105) + 'bbbbb' + '.'.repeat(10) + 'wwww' + '.'.repeat(101),
    finished: true, rates: { black: 1, white: 0, draw: 0 },
  });
  for (const invalid of [
    '{"moves":',
    JSON.stringify({ moves: [], board: [] }),
    JSON.stringify({ moves: [null] }),
    JSON.stringify({ moves: [{ row: 0, col: 0, player: 1 }] }),
    JSON.stringify({ moves: [{ row: 0, col: 0 }, { row: 0, col: 0 }] }),
    JSON.stringify({ moves: [{ row: 15, col: 7 }] }),
    JSON.stringify({ moves: [{ row: 0, col: 0.5 }] }),
    JSON.stringify({ moves: Array(226).fill({ row: 0, col: 0 }) }),
    JSON.stringify({ moves: [...winningMoves, { row: 0, col: 0 }] }),
  ]) {
    const result = await post(invalid, proof);
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'INVALID_POSITION' });
  }
  const oversized = await post('{"moves":[]}' + ' '.repeat(8 * 1024), proof);
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toEqual({ error: 'BODY_TOO_LARGE' });
  expect((await post(body, { ...proof, 'Content-Type': 'text/plain' })).status).toBe(415);
});

it('limits practice odds requests per guest session', async () => {
  server = await createGameHallServer({ databasePath: ':memory:', host: '127.0.0.1', port: 0, isProduction: false, isTest: true,
    publicOrigin: TEST_ORIGIN, allowedOrigins: new Set([TEST_ORIGIN]), webDistPath: 'missing-web-dist', }).start();
  const session = await fetch(`${server.url}/api/session`, { method: 'POST' });
  const cookie = session.headers.getSetCookie()[0]!.split(';', 1)[0]!;
  const request = () => fetch(`${server!.url}/api/practice/gomoku/odds`, {
    method: 'POST', body: '{}', headers: { Cookie: cookie, Origin: TEST_ORIGIN, 'Content-Type': 'application/json' },
  });
  for (let count = 0; count < 180; count++) {
    const response = await request();
    expect(response.status).toBe(400);
    await response.body?.cancel();
  }
  const limited = await request();
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('60');
  expect(await limited.json()).toEqual({ error: 'RATE_LIMITED' });
});
