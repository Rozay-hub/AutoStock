import net from 'node:net';
import { execSync, spawn } from 'node:child_process';
import process from 'node:process';
import path from 'node:path';

const root = process.cwd();
const apiEntrypoint = path.join(root, 'apps', 'api', 'dist', 'main.js');

function log(message) {
  console.log(`[snapshot-e2e-runner] ${message}`);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function run(command) {
  log(`$ ${command}`);
  execSync(command, { stdio: 'inherit', shell: true });
}

function runNodeScript(scriptPath, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], { env, stdio: 'inherit' });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Script failed with exit code ${code}`));
    });
    child.on('error', reject);
  });
}

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };

    socket.setTimeout(1000);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate free port')));
        return;
      }
      const port = address.port;
      server.close((closeError) => {
        if (closeError) reject(closeError);
        else resolve(port);
      });
    });
  });
}

async function waitForApi(baseUrl, timeoutMs) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/auth/login`, { method: 'OPTIONS' });
      if (res.status >= 200) return true;
    } catch {
      // Retry until timeout.
    }
    await wait(500);
  }
  return false;
}

async function main() {
  const dbReady = await isPortOpen(5432);
  if (!dbReady) {
    throw new Error('Postgres not reachable on 127.0.0.1:5432');
  }

  run('npm run build:packages');
  run('npm run build:api');

  const port = Number(process.env.PORT || (await getFreePort()));
  const apiBaseUrl = process.env.API_BASE_URL || `http://127.0.0.1:${port}`;
  const enabledDomains =
    process.env.SNAPSHOT_DOMAINS ||
    'inventory,settings,sales,payments,customers,catalog';

  const env = {
    ...process.env,
    DB_HOST: process.env.DB_HOST || 'localhost',
    DB_PORT: process.env.DB_PORT || '5432',
    DB_USER: process.env.DB_USER || 'autostock_user',
    DB_PASSWORD: process.env.DB_PASSWORD || 'autostock_pass',
    DB_NAME: process.env.DB_NAME || 'autostock_dev',
    JWT_SECRET: process.env.JWT_SECRET || 'autostock-access-local-dev-secret',
    PORT: String(port),
    NODE_ENV: process.env.NODE_ENV || 'development',
    API_BASE_URL: apiBaseUrl,
    SYNC_SNAPSHOT_MODE: process.env.SYNC_SNAPSHOT_MODE || '1',
    SNAPSHOT_ROLLOUT_PHASE: process.env.SNAPSHOT_ROLLOUT_PHASE || '4',
    SNAPSHOT_DOMAINS: enabledDomains,
  };

  log(`API_BASE_URL=${env.API_BASE_URL}`);
  log(`SNAPSHOT_DOMAINS=${env.SNAPSHOT_DOMAINS}`);

  const api = spawn(process.execPath, [apiEntrypoint], { env, stdio: 'inherit' });

  try {
    const up = await waitForApi(env.API_BASE_URL, 30000);
    if (!up) {
      throw new Error(`API did not become ready at ${env.API_BASE_URL}`);
    }

    await runNodeScript(path.join(root, 'tests', 'e2e', 'snapshot-convergence.e2e.mjs'), env);
    log('all snapshot scenarios passed');
  } finally {
    api.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('[snapshot-e2e-runner] FAIL', err?.message || err);
  process.exit(1);
});
