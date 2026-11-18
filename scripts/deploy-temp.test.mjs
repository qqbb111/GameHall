import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const deploy = fileURLToPath(new URL('./deploy-temp.mjs', import.meta.url));
const quickOrigin = 'https://gamehall-deploy-test.trycloudflare.com';
const timedOutOrigin = 'https://gamehall-deploy-timeout.trycloudflare.com';
const dataModule = (source) => 'data:text/javascript,' + encodeURIComponent(source);
// Send a signal event through IPC so Windows can exercise the same shutdown handler.
const shutdownHook = dataModule(
  "process.once('message', () => { process.disconnect(); process.emit('SIGTERM'); });",
);

function tunnelHook({ fail = false, retry = false } = {}) {
  const childCode = fail
    ? 'console.error("ERR provisioning failed"); process.exit(1);'
    : `process.stderr.write('INF | https://gamehall-deploy-');
       setTimeout(() => console.error('test.trycloudflare.com |'), 30);
       setInterval(() => {}, 1000);`;

  // Substitute only cloudflared and the public health route. The GameHall origin is real.
  return dataModule(`
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const { spawn } = cp;
    const fetchReal = globalThis.fetch;
    const realTimeout = AbortSignal.timeout;
    let attempts = 0;
    let expireFirstAttempt;
    AbortSignal.timeout = (ms) => {
      if (${retry} && ms === 60_000 && attempts === 1) {
        const deadline = new AbortController();
        expireFirstAttempt = () => deadline.abort();
        return deadline.signal;
      }
      return realTimeout(ms);
    };
    cp.spawn = (file, args, options) => {
      if (file !== 'cloudflared') return spawn(file, args, options);
      attempts++;
      const protocol = args[args.indexOf('--protocol') + 1];
      console.log('Tunnel transport:', protocol);
      const target = args.at(-1);
      const firstAttempt = ${retry} && attempts === 1;
      let probes = 0;
      globalThis.fetch = async (url, options) => {
        if (firstAttempt && url === '${timedOutOrigin}/healthz') {
          setImmediate(expireFirstAttempt);
          return new Response(null, { status: 530 });
        }
        if (url !== '${quickOrigin}/healthz') return fetchReal(url, options);
        if (++probes === 1) return new Response(null, { status: 503 });
        const response = await fetchReal(target + '/healthz', options);
        console.log('Public health verified');
        return response;
      };
      const code = firstAttempt
        ? 'console.error("ERR TLS handshake with edge error: EOF"); console.error("INF | ${timedOutOrigin} |"); setInterval(() => {}, 1000);'
        : ${JSON.stringify(childCode)};
      return spawn(process.execPath, ['-e', code], options);
    };
    syncBuiltinESMExports();
  `);
}

async function availablePort(host) {
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  const closed = once(socket, 'close');
  socket.close();
  await closed;
  return port;
}

async function checkDeployment(host, args, proxyOrigin, extraImports = [], rejectedOrigin = 'https://unrelated.example') {
  const port = await availablePort(host);
  const address = `http://${host}:${port}`;
  const origin = proxyOrigin ?? address;
  const temp = await mkdtemp(join(tmpdir(), 'gamehall-deploy-test-'));
  const child = fork(deploy, ['--skip-build', '--port', String(port), ...args], {
    silent: true,
    execArgv: ['--import', shutdownHook, ...extraImports.flatMap((hook) => ['--import', hook])],
    env: {
      ...process.env,
      TMPDIR: temp,
      TMP: temp,
      TEMP: temp,
      // Existing deployment settings must not leak into the temporary instance.
      NODE_ENV: proxyOrigin ? 'development' : 'production',
      HOST: 'invalid.invalid',
      PORT: 'invalid',
      DATABASE_PATH: join(temp, 'must-not-use.sqlite'),
      PUBLIC_ORIGIN: 'https://unrelated.example',
      ALLOWED_ORIGINS: 'https://unrelated.example',
    },
  });
  const closed = once(child, 'close');
  let logs = '';
  child.stdout.on('data', (data) => { logs += data; });
  child.stderr.on('data', (data) => { logs += data; });

  try {
    const deadline = Date.now() + 5000;
    while (!logs.includes(`GameHall: ${origin}`) && child.exitCode === null && Date.now() < deadline) await delay(30);
    assert.ok(logs.includes(`GameHall: ${origin}`), logs);
    if (extraImports.length) assert.match(logs, /Public health verified\r?\nGameHall:/u);
    if (rejectedOrigin === timedOutOrigin) {
      assert.deepEqual([...logs.matchAll(/Tunnel transport: (\w+)/gu)].map((match) => match[1]), ['quic', 'http2']);
      assert.match(logs, /TLS handshake with edge error: EOF[\s\S]*HTTP 530[\s\S]*Retrying once/u);
      assert.doesNotMatch(logs, /GameHall: https:\/\/gamehall-deploy-timeout/u);
    }
    const fetchLocal = (path, options) => fetch(`${address}${path}`, { signal: AbortSignal.timeout(3000), ...options });
    const health = await fetchLocal('/healthz');
    assert.deepEqual(await health.json(), { ok: true });
    assert.equal(health.headers.get('content-security-policy').includes('upgrade-insecure-requests'), Boolean(proxyOrigin));

    const page = await fetchLocal('/');
    assert.equal(page.status, 200);
    const asset = (await page.text()).match(/<script\b[^>]*\bsrc="(\/assets\/[^"\s]+\.js)"/u)?.[1];
    assert.ok(asset, 'Built HTML must reference a JS bundle');
    const bundle = await fetchLocal(asset);
    assert.equal(bundle.status, 200);
    assert.match(bundle.headers.get('content-type'), /javascript/u);
    await bundle.arrayBuffer();

    const session = await fetchLocal('/api/session', { method: 'POST' });
    assert.equal(session.status, 200);
    const cookie = session.headers.get('set-cookie');
    assert.ok(cookie);
    assert.equal(/; Secure(?:;|$)/u.test(cookie), Boolean(proxyOrigin));
    assert.ok((await session.json()).sessionId);
    const polling = '/socket.io/?EIO=4&transport=polling';
    const blocked = await fetchLocal(polling, { headers: { Cookie: cookie.split(';')[0], Origin: rejectedOrigin } });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    await blocked.arrayBuffer();
    const allowed = await fetchLocal(polling, { headers: { Cookie: cookie.split(';')[0], Origin: origin } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), origin);
    assert.match(await allowed.text(), /^0\{"sid":/u);
  } finally {
    if (child.connected) child.send('stop');
    const forceStop = setTimeout(() => child.kill(), 5000);
    try {
      const [code, signal] = await closed;
      assert.deepEqual([code, signal], [0, null], logs);
      assert.deepEqual(await readdir(temp), [], 'Temporary database and directory must be removed');
    } finally {
      clearTimeout(forceStop);
      // Keep any unexpected files for diagnosis rather than deleting them.
      if ((await readdir(temp)).length === 0) await rmdir(temp);
    }
  }
}

test('temporary deployment serves the built site over local HTTP', () => checkDeployment('127.0.0.1', ['--local']));

const lan = Object.values(networkInterfaces()).flat().find((entry) => entry.family === 'IPv4' && !entry.internal)?.address;
test('temporary deployment accepts the configured LAN address', { skip: !lan }, () => checkDeployment(lan, ['--lan', lan]));

test('temporary deployment behind an HTTPS proxy uses the public origin and secure cookies', () => {
  const origin = 'https://play.example.com';
  return checkDeployment('127.0.0.1', ['--public-origin', origin], origin);
});

test('default deployment advertises the verified tunnel URL and accepts that exact origin', () => {
  return checkDeployment('127.0.0.1', [], quickOrigin, [tunnelHook()]);
});

test('a QUIC startup timeout retries over HTTP/2 and removes the old origin', () => {
  return checkDeployment('127.0.0.1', [], quickOrigin, [tunnelHook({ retry: true })], timedOutOrigin);
});

test('tunnel provisioning failure exits with an explanation and cleans up', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'gamehall-deploy-test-'));
  try {
    await assert.rejects(promisify(execFile)(process.execPath, [
      '--import', tunnelHook({ fail: true }), deploy, '--skip-build',
    ], {
      env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp },
      timeout: 5000,
    }), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Cloudflare Tunnel exited \(1\).*provisioning failed/u);
      assert.doesNotMatch(error.stdout, /GameHall: https:/u);
      return true;
    });
    assert.deepEqual(await readdir(temp), []);
  } finally {
    if ((await readdir(temp)).length === 0) await rmdir(temp);
  }
});
