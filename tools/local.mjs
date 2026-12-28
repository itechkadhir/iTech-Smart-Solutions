import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { startPortal } from './portal.mjs'
import { apiTarget, localApi } from '../frontend/apiTarget.mjs'

const dev = process.argv.includes('--dev')
const target = apiTarget(dev ? 'development' : 'production')
let api, vite, timer

async function startLocalApi() {
  api = fork('local.mjs', [], {
    cwd: resolve('../backend'),
    windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot },
  })
  const { port, teamEnabled } = await Promise.race([
    once(api, 'message').then(([ready]) => ready),
    once(api, 'exit').then(() => { throw Error('Local API failed to start') }),
  ])
  if ('http://127.0.0.1:' + port !== target) throw Error('Unexpected local API port')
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
  } else if (teamEnabled) {
    throw Error('Tasks and Calendar access failed')
  }
}

try {
  // Never reuse an existing listener or fall back to a different database.
  if (target === localApi) await startLocalApi()
  vite = await startPortal(target, { dev })
  console.log('Ready http://127.0.0.1:5173/#dashboard', process.pid,
    api ? 'local API ' + api.pid : 'external API', target)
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
  if (api?.pid && api.exitCode === null && api.signalCode === null) {
    const exited = once(api, 'exit')
    if (api.connected) api.send('shutdown')
    await exited
  }
  await vite?.close()
}
