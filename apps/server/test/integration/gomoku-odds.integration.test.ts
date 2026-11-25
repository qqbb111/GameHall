import { afterEach, expect, it } from 'vitest';
import type { GomokuState } from '@gamehall/game-core';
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
