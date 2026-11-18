import { execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverEntry = new URL('../apps/server/dist/server.js', import.meta.url);
const webEntry = new URL('../apps/web/dist/index.html', import.meta.url);
const tunnelStartupMs = 60_000;

class TunnelStartupTimeout extends Error {}

async function waitForPublicHealth(origin, signal, report) {
  while (!signal.aborted) {
    try {
      const response = await fetch(`${origin}/healthz`, {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      if (response.ok && (await response.json()).ok === true) return;
      report(`public health check returned HTTP ${response.status}`);
      if (!response.bodyUsed) await response.body?.cancel();
    } catch (error) {
      // DNS and the tunnel route can take a moment to become available.
      report(error.cause?.code ?? error.message);
    }
    await delay(1000, undefined, { signal });
  }
  signal.throwIfAborted();
}

async function runTunnelAttempt(target, configPath, allowedOrigins, shutdown, protocol) {
  const tunnel = spawn('cloudflared', [
    'tunnel', '--config', configPath, '--no-autoupdate', '--protocol', protocol, '--url', target,
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  const discovered = Promise.withResolvers();
  let spawnError;
  let lastError;
  let lastProbe;
  let assignedOrigin;
  tunnel.once('error', (error) => { spawnError = error; });
  const closed = new Promise((resolve) => tunnel.once('close', (code, signal) => resolve({ code, signal })));
  const ended = closed.then(({ code, signal }) => {
    if (spawnError?.code === 'ENOENT') throw new Error('cloudflared is required. On Windows, run: winget install --id Cloudflare.cloudflared -e');
    if (spawnError) throw spawnError;
    throw new Error(`Cloudflare Tunnel exited (${signal ?? code}).${lastError ? ` ${lastError}` : ''}`);
  });

  for (const stream of [tunnel.stdout, tunnel.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      const match = line.match(/\bhttps:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s/|"']|$)/u);
      if (match && !assignedOrigin) {
        assignedOrigin = match[0];
        discovered.resolve(assignedOrigin);
      }
      if (/\b(?:ERR|FTL)\b/u.test(line)) lastError = line;
    });
  }

  const finished = new AbortController();
  const startup = AbortSignal.any([shutdown, finished.signal, AbortSignal.timeout(tunnelStartupMs)]);
  const canceled = once(startup, 'abort').then(() => {
    const stage = assignedOrigin ? 'The assigned link did not pass the public health check' : 'Cloudflare did not assign a public link';
    const details = [lastError, lastProbe].filter(Boolean).join('\n');
    throw new TunnelStartupTimeout(`${stage} within ${tunnelStartupMs / 1000} seconds.${details ? `\n${details}` : ''}`);
  });
  const stopTunnel = () => { tunnel.kill(); };
  shutdown.addEventListener('abort', stopTunnel, { once: true });
  try {
    const origin = await Promise.race([discovered.promise, ended, canceled]);
    allowedOrigins.add(origin);
    console.log('Public address assigned. Checking that friends can reach GameHall…');
    await Promise.race([waitForPublicHealth(origin, startup, (detail) => { lastProbe = detail; }), ended, canceled]);
    console.log(`GameHall: ${origin}`);
    console.log('Share this link with friends. Keep this terminal open and press Ctrl+C to stop.');
    await ended;
  } catch (error) {
    if (!shutdown.aborted) throw error;
  } finally {
    finished.abort();
    if (assignedOrigin) allowedOrigins.delete(assignedOrigin);
    shutdown.removeEventListener('abort', stopTunnel);
    stopTunnel();
    await closed;
  }
}

async function shareThroughTunnel(target, configPath, allowedOrigins, shutdown) {
  writeFileSync(configPath, '{}\n');
  console.log('Requesting a temporary public HTTPS link from Cloudflare using QUIC…');
  try {
    await runTunnelAttempt(target, configPath, allowedOrigins, shutdown, 'quic');
  } catch (error) {
    if (!(error instanceof TunnelStartupTimeout)) throw error;
    if (shutdown.aborted) return;
    console.warn(`${error.message}\nRetrying once with a fresh Cloudflare tunnel using HTTP/2…`);
    try {
      await runTunnelAttempt(target, configPath, allowedOrigins, shutdown, 'http2');
    } catch (retryError) {
      if (!(retryError instanceof TunnelStartupTimeout)) throw retryError;
      throw new Error(`${retryError.message}\nCheck outbound UDP/TCP 7844 or try another network, then run: pnpm deploy:temp --skip-build`);
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string' },
      local: { type: 'boolean' },
      lan: { type: 'string' },
      'public-origin': { type: 'string' },
      'skip-build': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) {
    console.log(`Usage: pnpm deploy:temp [--port <port>] [--local | --lan <local IPv4> | --public-origin <https://host>] [--skip-build]
  Default: create a shareable HTTPS link using cloudflared and choose a free loopback port.
  --local: listen on 127.0.0.1 over HTTP without a public link.
  --lan: listen on the specified local network interface over HTTP.
  --public-origin: use an existing HTTPS reverse proxy forwarding to 127.0.0.1:<port>.
  --skip-build: reuse existing build artifacts.`);
    return;
  }

  const publicTunnel = !values.local && values.lan === undefined && values['public-origin'] === undefined;
  const port = Number(values.port ?? (publicTunnel ? 0 : 3000));
  if (values.port !== undefined && (!/^\d+$/.test(values.port) || port < 1 || port > 65535)) {
    throw new Error('--port must be an integer from 1 to 65535.');
  }
  if ([values.local, values.lan !== undefined, values['public-origin'] !== undefined].filter(Boolean).length > 1) {
    throw new Error('Choose only one of --local, --lan, or --public-origin.');
  }

  const host = values.lan ?? '127.0.0.1';
  if (values.lan !== undefined && !Object.values(networkInterfaces()).flat().some(
    (entry) => entry.family === 'IPv4' && !entry.internal && entry.address === host,
  )) {
    throw new Error('--lan must be an IPv4 address assigned to a local network interface.');
  }

  let publicOrigin = new URL(`http://${host}:${port}`).origin;
  const behindProxy = values['public-origin'] !== undefined;
  if (behindProxy) {
    const url = URL.parse(values['public-origin']);
    if (!url || url.protocol !== 'https:' || ![url.origin, `${url.origin}/`].includes(values['public-origin'])) {
      throw new Error('--public-origin must be an HTTPS origin such as https://play.example.com.');
    }
    publicOrigin = url.origin;
  }

  if (!values['skip-build']) {
    // These commands are fixed strings; no user arguments are passed to the shell.
    execSync('pnpm install --frozen-lockfile --prod=false', { cwd: root, stdio: 'inherit' });
    execSync('pnpm build', { cwd: root, stdio: 'inherit' });
  }
  if (!existsSync(serverEntry) || !existsSync(webEntry)) {
    throw new Error('Build artifacts are missing. Run again without --skip-build.');
  }

  const dataDir = mkdtempSync(join(tmpdir(), 'gamehall-deploy-'));
  const databasePath = join(dataDir, 'gamehall.sqlite');
  const tunnelConfig = join(dataDir, 'tunnel.yml');
  process.once('exit', () => {
    try {
      for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${databasePath}${suffix}`, { force: true });
      rmSync(tunnelConfig, { force: true });
      rmdirSync(dataDir);
    } catch (error) {
      console.error(`Could not remove temporary data at ${dataDir}: ${error.message}`);
    }
  });

  const allowedOrigins = new Set(publicTunnel ? [] : [publicOrigin]);
  Object.assign(process.env, {
    HOST: host,
    PORT: String(port),
    DATABASE_PATH: databasePath,
    NODE_ENV: publicTunnel || behindProxy ? 'production' : 'development',
    PUBLIC_ORIGIN: publicOrigin,
    ALLOWED_ORIGINS: publicOrigin,
  });

  const shutdown = new AbortController();
  const requestStop = () => shutdown.abort();
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
  const { createGameHallServer } = await import(serverEntry.href);
  const running = await createGameHallServer({ allowedOrigins }).start();

  try {
    if (shutdown.signal.aborted) return;
    if (publicTunnel) {
      await shareThroughTunnel(running.url, tunnelConfig, allowedOrigins, shutdown.signal);
      return;
    }
    console.log(`GameHall: ${publicOrigin}`);
    if (behindProxy) console.log(`Proxy target: http://${host}:${port} (forward HTTP and WebSocket traffic)`);
    console.log('Press Ctrl+C to stop and discard temporary rooms.');
    await once(shutdown.signal, 'abort');
  } finally {
    await running.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`Temporary deployment failed: ${error.message}`);
  process.exit(1);
}
