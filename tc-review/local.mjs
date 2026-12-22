import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { createServer as createSocket } from 'node:net'
import { startPortal } from './portal.mjs'

// Standalone development still uses a private API port.
const host = '127.0.0.1'
async function privatePort() {
  const socket = createSocket().listen(0, host)
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((done) => socket.close(done))
  return [3001, 3306, 5173].includes(port) ? privatePort() : port
}

if (process.env.NODE_ENV === 'test' || process.env.ITECH_ISOLATED_TEST === '1') {
  throw Error('The staff launcher uses operational data. Run npm test for disposable staging.')
}
const config = parseEnv(readFileSync('../backend/.env', 'utf8'))
if (
  config.DB_HOST !== host ||
  config.DB_PORT !== '3306' ||
  config.DB_NAME !== 'itech_service' ||
  !config.TC_DB_USER ||
  !config.TC_DB_PASSWORD
) {
  throw Error('Expected the configured local iTech database and team account')
}
// Staff actions and the customer link must use the same in-memory agreement.
async function hostedSigningActive() {
  if (config.SIGNING_ENABLED !== 'true' || !config.SIGNING_STAFF_KEY ||
      config.PORT !== '3001' || process.env.ITECH_AGREEMENT_TEST_ORIGIN) return false

  try {
    const health = await fetch('http://127.0.0.1:3001/api/health', {
      redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (health.ok && (await health.json()).status === 'ok') return true
    throw Error('The hosted iTech backend is not ready.')
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false
    throw error
  }
}

function startPrivateApi(apiPort) {
  return spawn(process.execPath, ['server.js'], {
    cwd: resolve('../backend'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    env: {
      SIGNING_ENABLED: 'true',
      SIGNING_STAFF_ORIGIN: 'http://127.0.0.1:5173',
      PUBLIC_APP_URL: 'http://127.0.0.1:' + (config.SIGNING_PORT || '3012'),
      SIGNING_LOCAL_ONLY: config.PUBLIC_APP_URL ? 'false' : 'true',
      ...config,
      // The temporary origin is scoped to this launch, never written to .env.
      AGREEMENT_TEST_ORIGIN: process.env.ITECH_AGREEMENT_TEST_ORIGIN || '',
      SystemRoot: process.env.SystemRoot,
      PORT: String(apiPort),
    },
  })
}

let api, vite, timer
try {
  const shared = await hostedSigningActive()
  const apiPort = shared ? config.PORT : await privatePort()
  const target = 'http://' + host + ':' + apiPort
  if (!shared) {
    api = startPrivateApi(apiPort)
    await Promise.race([
      once(api.stdout, 'data'),
      once(api, 'exit').then(() => {
        throw Error('API failed')
      }),
    ])
  }
  api?.stdout.resume()
  if (!(await fetch(target + '/api/health')).ok) throw Error('Health check failed')
  const access = await fetch(target + '/api/tc/availability')
  if (access.ok) {
    const { binding } = await access.json()
    const state = await fetch(target + '/api/tc/state', {
      headers: {
        Cookie: access.headers.get('set-cookie').split(';')[0],
        'X-TC-Binding': binding,
      },
    })
    if (!state.ok) throw Error('Cannot open Tasks and Calendar in itech_service')
  } else if (config.TC_ENABLED !== 'false') {
    throw Error('Tasks and Calendar access failed')
  }
  vite = await startPortal(target, { dev: process.argv.includes('--dev') })
  console.log('Ready http://127.0.0.1:5173/#dashboard', process.pid, api?.pid ?? 'shared signing API')
  await new Promise((done) => {
    timer = setInterval(() => {
      if (existsSync('.stage/stop-' + process.pid)) done()
    }, 1000)
    process.once('SIGINT', done)
    process.once('SIGTERM', done)
    api?.once('exit', done)
  })
} finally {
  clearInterval(timer)
  await vite?.close()
  if (api?.pid && api.exitCode === null && api.signalCode === null) {
    const exited = once(api, 'exit')
    if (api.connected) api.send('shutdown')
    await exited
  }
}
