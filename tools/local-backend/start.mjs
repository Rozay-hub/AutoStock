// Local test backend for AutoStock: a throwaway Postgres (stored in ./.pgdata) plus the API on http://localhost:3100.
// Nothing here talks to the live Railway server.
import EmbeddedPostgres from 'embedded-postgres'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../..')
const dataDir = path.join(here, '.pgdata')
const PG_PORT = 54329
const API_PORT = Number(process.env.LOCAL_API_PORT || 3100)

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'autostock',
  password: 'autostock-local',
  port: PG_PORT,
  persistent: true,
  onLog: () => {},
})

const fresh = !existsSync(path.join(dataDir, 'PG_VERSION'))
if (fresh) {
  console.log('Creating local test database (first run)...')
  await pg.initialise()
}
await pg.start()
if (fresh) await pg.createDatabase('autostock_local')
console.log(`Local Postgres running on port ${PG_PORT}`)

const apiDir = path.join(repo, 'apps/api')
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: String(API_PORT),
  DB_HOST: '127.0.0.1',
  DB_PORT: String(PG_PORT),
  DB_USER: 'autostock',
  DB_PASSWORD: 'autostock-local',
  DB_NAME: 'autostock_local',
  JWT_SECRET: 'local-test-only-not-a-real-secret',
  DATABASE_URL: '',
  SENTRY_DSN: '',
  RESEND_API_KEY: '',
}
delete env.DATABASE_URL

const api = spawn(process.execPath, [path.join(apiDir, 'dist/main.js')], { cwd: apiDir, env, stdio: 'inherit' })
console.log(`Local API starting on http://localhost:${API_PORT}`)

const stop = async () => {
  api.kill()
  await pg.stop().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
api.on('exit', async (code) => {
  console.log(`API stopped (code ${code}).`)
  await pg.stop().catch(() => {})
  process.exit(code ?? 0)
})
