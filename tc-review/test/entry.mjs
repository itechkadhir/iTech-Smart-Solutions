import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { setTimeout as pause } from 'node:timers/promises'
import { build } from '../../frontend/node_modules/vite/dist/node/index.js'
import { migrate } from '../../backend/tc/migration.mjs'
import { database, freePort, grantTeamTables } from './stage.mjs'

const secretValue = () => randomBytes(32).toString('hex')
const key = secretValue()
const verifier = createHash('sha256').update(key).digest('hex')

// Bundle the actual workers with a disposable admission verifier. All service
// bindings below discard their configured hostname and use our loopback fixture.
async function worker(path) {
  const results = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [{
      name: 'fixture-access',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/access.json')) return JSON.stringify({ sha256: verifier })
      },
    }],
    build: {
      write: false,
      lib: { entry: resolve(path), formats: ['es'], fileName: 'worker' },
    },
  })
  const { code } = [results].flat()[0].output.find(item => item.isEntry)
  return (await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))).default
}

const staff = await worker('../frontend/worker.js')
const publicSite = await worker('../backend/signing/worker/worker.js')
const dir = mkdtempSync(join(tmpdir(), 'tc-isolated-entry-'))
const fixture = await database(dir)
let child
try {
  const { admin, users } = fixture
  const db = users.test_host
  assert.equal(db.host, '127.0.0.1')
  assert.equal(db.database, 'synthetic')
  assert.notEqual(+db.port, 3306)
  const core = [
    'customers', 'tickets', 'ticket_signatures', 'ticket_email_links', 'report_email_links', 'service_reports', 'product_categories',
    'product_types', 'ticket_products', 'ticket_product_serials', 'itech_schema_releases', 'quotations',
  ]
  async function checkTables(allowed) {
    const [rows] = await admin.query('SHOW TABLES')
    assert.deepEqual(rows.map(row => Object.values(row)[0]).sort(), allowed.toSorted())
  }
  await checkTables(core)
  await migrate(admin, { enabled: true })
  await checkTables([...core, 'tc_schema', 'tc_revisions', 'tc_tasks', 'tc_lists', 'tc_stars'])
  console.log('PASS fresh core and Tasks/Calendar table inventories')
  await grantTeamTables(admin)
  const candidates = [10080, 6000, 6667, 3012, 49153]
  assert.equal(await freePort(() => candidates.shift()), 49153)
  await assert.rejects(freePort(() => 10080), /No browser-compatible test port/)
  console.log('PASS browser-blocked and operational ports skipped, retries bounded')
  const port = await freePort()
  const signing = await freePort()
  assert.notEqual(port, signing)
  for (const p of [port, signing]) assert.ok(![3001, 3012, 3013, 3306, 5173].includes(p))
  const origin = 'https://staff.example.test'
  const customer = 'https://sign.example.test'
  const secret = secretValue()
  const proxyKey = secretValue()
  child = spawn(process.execPath, ['server.js'], {
    cwd: '../backend',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      SystemRoot: process.env.SystemRoot, ITECH_ISOLATED_TEST: '1',
      DB_HOST: db.host, DB_NAME: db.database, DB_PORT: String(db.port),
      DB_USER: db.user, DB_PASSWORD: db.password,
      TC_DB_USER: users.test_tc.user, TC_DB_PASSWORD: users.test_tc.password,
      PORT: String(port), SIGNING_ENABLED: 'true', SIGNING_PORT: String(signing),
      PUBLIC_APP_URL: customer, SIGNING_STAFF_KEY: secret, SIGNING_PROXY_KEY: proxyKey,
    },
  })
  const exit = once(child, 'exit')
  let logs = ''
  const capture = data => { logs += data }
  child.stdout.on('data', capture)
  child.stderr.on('data', capture)
  const timeout = ms => pause(ms, null, { ref: false }).then(() => { throw Error('Fixture timeout') })
  await Promise.race([once(child.stdout, 'data'), timeout(12000)])
  assert.match(logs, /Local API listening/)
  const binding = p => ({
    fetch(url, options) {
      const { pathname, search } = new URL(url)
      return fetch('http://127.0.0.1:' + p + pathname + search, { ...options, duplex: 'half' })
    },
  })
  const env = { BACKEND: binding(port), AGREEMENTS: binding(signing), SIGNING_STAFF_KEY: secret, SIGNING_PROXY_KEY: proxyKey }
  let cookie = ''
  const api = (path, body, headers) => staff.fetch(new Request(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, origin, 'X-Signing-Intent': 'staff', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), env)
  const site = (path, body, address = '192.0.2.10') => publicSite.fetch(new Request(customer + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin: customer, 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
    body: JSON.stringify(body),
  }), env)
  assert.equal((await api('ready')).status, 401)
  const admission = await api('session', {}, { 'X-iTech-Link': key })
  assert.equal(admission.status, 204)
  cookie = admission.headers.get('set-cookie').split(';')[0]
  assert.equal((await api('ready')).status, 200)
  assert.equal((await api('tc/availability')).status, 200)
  assert.equal((await api('products')).status, 200)
  for (const path of ['customers', 'tickets', 'tickets?view=summary', 'tickets?view=list']) {
    const result = await api(path)
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), [])
  }
  console.log('PASS streamed compatibility arrays through the real API and staff Worker')
  assert.equal((await site('/api/tickets')).status, 404)
  const html = await (await site('/sign/')).text()
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)[1]
  assert.equal((await site(script)).status, 200)
  for (let i = 0; i < 60; i++) {
    assert.equal((await site('/sign/review', { token: 'bad' }, '192.0.2.11')).status, 400)
  }
  assert.equal((await site('/sign/review', { token: 'bad' }, '192.0.2.11')).status, 429)
  assert.equal((await site('/sign/review', { token: 'bad' })).status, 400)
  console.log('PASS isolated signing buckets across one proxy connection')
  const draft = {
    id: 'TEST-ENTRY', name: 'Synthetic Person', email: 'lab@example.test',
    issue: 'Synthetic issue', date: '2026-01-03T01:00:00.000Z',
  }
  const stream = await api('signatures/agreement', { draft })
  assert.equal(stream.status, 200)
  const reader = createInterface({ input: Readable.fromWeb(stream.body) })[Symbol.asyncIterator]()
  async function next() {
    for (;;) {
      const event = await Promise.race([reader.next(), timeout(5000)])
      assert.equal(event.done, false)
      if (event.value) return JSON.parse(event.value)
    }
  }
  const link = await next()
  assert.equal(link.type, 'ready')
  const { id, token } = link
  assert.equal((await api('signatures/agreement-email', { id, token })).status, 409)
  assert.equal((await site('/sign/review', { token })).status, 200)
  assert.equal((await next()).type, 'viewed')
  child.send('shutdown')
  for (let i = 0; i < 100 && !logs.includes('Shutdown requested'); i++) await pause(20)
  assert.equal((await api('ready')).status, 503)
  assert.equal((await api('signatures/agreement', { draft })).status, 503)
  const signed = site('/sign/sign', {
    token, name: 'Test recipient', consent: true, strokes: [[[10, 40], [70, 90]]],
  })
  const event = await next()
  assert.equal(event.type, 'agreement')
  assert.equal((await api('signatures/ack', { id, nonce: event.nonce })).status, 204)
  assert.equal((await signed).status, 200)
  const { proof } = await next()
  const created = await api('tickets', { ...draft, agreement: proof })
  assert.equal(created.status, 201)
  assert.equal((await next()).type, 'used')
  assert.equal((await Promise.race([exit, timeout(12000)]))[0], 0)
  for (const value of [draft.name, draft.email, draft.issue, token, proof, key, secret, proxyKey, db.password]) {
    assert.equal(logs.includes(value), false)
  }
  assert.equal((await admin.query('SELECT COUNT(*) n FROM ticket_signatures'))[0][0].n, 1)
  console.log('PASS real API, both Worker bundles, staff gate, synthetic streamed signing and missing SMTP')
  console.log('PASS shutdown refused new sessions, drained approved ticket and closed pools, checked logs')
} finally {
  if (child?.exitCode === null) child.kill()
  await fixture.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
