import net from 'node:net';
import { execSync, spawn } from 'node:child_process';
import process from 'node:process';
import path from 'node:path';

const root = process.cwd();
const apiEntrypoint = path.join(root, 'apps', 'api', 'dist', 'main.js');

function log(msg) {
  console.log(`[api-e2e-runner] ${msg}`);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function waitForApi(baseUrl, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/auth/login`, { method: 'OPTIONS' });
      if (res.status >= 200) return true;
    } catch {
      // Retry
    }
    await wait(500);
  }
  return false;
}

function run(cmd) {
  log(`$ ${cmd}`);
  execSync(cmd, { stdio: 'inherit', shell: true });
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

async function main() {
  const dbReady = await isPortOpen(5432);
  if (!dbReady) {
    throw new Error('Postgres not reachable on 127.0.0.1:5432');
  }

  run('npm run build:packages');
  run('npm run build:api');

  const env = {
    ...process.env,
    DB_HOST: process.env.DB_HOST || 'localhost',
    DB_PORT: process.env.DB_PORT || '5432',
    DB_USER: process.env.DB_USER || 'autostock_user',
    DB_PASSWORD: process.env.DB_PASSWORD || 'autostock_pass',
    DB_NAME: process.env.DB_NAME || 'autostock_dev',
    JWT_SECRET: process.env.JWT_SECRET || 'autostock-access-local-dev-secret',
    PORT: process.env.PORT || '3000',
    NODE_ENV: process.env.NODE_ENV || 'development',
    API_BASE_URL: process.env.API_BASE_URL || `http://localhost:${process.env.PORT || '3000'}`,
  };

  log('starting API process');
  const api = spawn(process.execPath, [apiEntrypoint], { env, stdio: 'inherit' });

  try {
    const up = await waitForApi(env.API_BASE_URL, 25000);
    if (!up) {
      throw new Error(`API did not become ready at ${env.API_BASE_URL}`);
    }

    await runNodeScript(path.join(root, 'tests', 'e2e', 'api-flow.mjs'), env);
    log('all checks passed');
  } finally {
    api.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('[api-e2e-runner] FAIL', err.message || err);
  process.exit(1);
});
