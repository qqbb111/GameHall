import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverEntry = new URL('../apps/server/dist/index.js', import.meta.url);
const webEntry = new URL('../apps/web/dist/index.html', import.meta.url);

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '3000' },
      lan: { type: 'string' },
      'public-origin': { type: 'string' },
      'skip-build': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) {
    console.log(`Usage: pnpm deploy:temp [--port 3000] [--lan <local IPv4> | --public-origin <https://host>] [--skip-build]
  Default: listen on 127.0.0.1 with an isolated temporary database.
  --lan: listen on the specified local network interface over HTTP.
  --public-origin: use an existing HTTPS reverse proxy forwarding to 127.0.0.1:<port>.
  --skip-build: reuse existing build artifacts.`);
    return;
  }

  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port < 1 || port > 65535) {
    throw new Error('--port must be an integer from 1 to 65535.');
  }
  if (values.lan !== undefined && values['public-origin'] !== undefined) {
    throw new Error('Choose either --lan or --public-origin.');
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
  process.once('exit', () => {
    try {
      for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${databasePath}${suffix}`, { force: true });
      rmdirSync(dataDir);
    } catch (error) {
      console.error(`Could not remove temporary data at ${dataDir}: ${error.message}`);
    }
  });

  Object.assign(process.env, {
    HOST: host,
    PORT: String(port),
    DATABASE_PATH: databasePath,
    NODE_ENV: behindProxy ? 'production' : 'development',
    PUBLIC_ORIGIN: publicOrigin,
    ALLOWED_ORIGINS: publicOrigin,
  });

  // The server entry handles SIGINT/SIGTERM in this same foreground process.
  await import(serverEntry.href);
  console.log(`GameHall: ${publicOrigin}`);
  if (behindProxy) console.log(`Proxy target: http://${host}:${port} (forward HTTP and WebSocket traffic)`);
  console.log('Press Ctrl+C to stop and discard temporary rooms.');
}

try {
  await main();
} catch (error) {
  console.error(`Temporary deployment failed: ${error.message}`);
  process.exit(1);
}
