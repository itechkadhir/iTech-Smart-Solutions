// Run only with stage.mjs's private host and disposable database.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import mysql from '../../backend/node_modules/mysql2/promise.js'
import { newQuotation } from '../../frontend/src/quotation.js'
import { database, prepare } from './stage.mjs'

const loopback = '127.0.0.1'
const submissionId = crypto.randomUUID()
const draft = {
  id: '', name: 'Recovery workshop', mobile: '9000000001', email: 'test@example.invalid',
  requestType: 'Product sales', issue: 'Printer', date: '2026-05-10T05:00:00.000Z',
}

async function child() {
  const [{ config, stopAt }] = await once(process, 'message')
  assert.equal(config.host, loopback)
  assert.notEqual(config.port, 3306)
  assert.equal(config.database, 'synthetic')
  assert.equal(config.user, 'test_host')
  const { createHost } = await import(pathToFileURL(join(process.cwd(), 'backend/before.mjs')))
  const pool = mysql.createPool({ ...config, connectionLimit: 2 })
  const [[row]] = await pool.query('SELECT DATABASE() db, @@datadir path')
  assert.equal(row.db, 'synthetic')
  assert.equal(realpathSync(row.path), realpathSync('data'))
  if (stopAt) {
    // Hold the request on the specified side of the real MariaDB commit.
    const get = pool.getConnection.bind(pool)
    pool.getConnection = async () => {
      const connection = await get()
      const commit = connection.commit.bind(connection)
      connection.commit = async () => {
        const [[{ tickets }]] = await connection.query('SELECT COUNT(*) tickets FROM tickets')
        if (stopAt === 'after') await commit()
        process.send({ stopAt, tickets })
        await new Promise(() => {})
      }
      return connection
    }
  }
  const server = createHost(pool, {}).listen(0, loopback)
  await once(server, 'listening')
  process.send({ port: server.address().port })
  process.once('disconnect', () => process.exit(0))
}

// All app connections pass through this disposable relay. Closing it drops
// open connections and rejects fresh ones without stopping any DB service.
async function relay(target) {
  assert.notEqual(target, 3306)
  const sockets = new Set()
  let online = true
  const server = createServer(client => {
    if (!online) return client.destroy()
    const upstream = connect(target, loopback)
    for (const [socket, other] of [[client, upstream], [upstream, client]]) {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
      socket.on('close', () => { sockets.delete(socket); other.destroy() })
      socket.pipe(other)
    }
  })
  server.listen(0, loopback)
  await once(server, 'listening')
  return {
    port: server.address().port,
    setOnline(value) {
      online = value
      if (!value) for (const socket of sockets) socket.destroy()
    },
    async close() {
      this.setOnline(false)
      await new Promise(resolve => server.close(resolve))
    },
  }
}

async function launch(dir, config, stopAt) {
  const app = fork(import.meta.filename, ['--fixture'], {
    cwd: dir, windowsHide: true, execArgv: [],
    env: { SystemRoot: process.env.SystemRoot, EMAIL_DEV: '0' },
  })
  const exit = once(app, 'exit')
  const close = async () => {
    if (app.exitCode === null && !app.signalCode) app.kill()
    await exit
  }
  const next = async () => {
    const [message] = await once(app, 'message', { signal: AbortSignal.timeout(15000) })
    return message
  }
  try {
    const ready = next()
    app.send({ config, stopAt })
    const { port } = await ready
    const request = async (path, body) => {
      const result = await fetch('http://' + loopback + ':' + port + '/api/' + path, {
        method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(12000), redirect: 'error',
      })
      return { status: result.status, data: await result.json() }
    }
    return { request, next, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function exercise(dir, db, link) {
  const config = { ...db.users.test_host, port: link.port }
  const tables = ['tickets', 'customers', 'ticket_identities', 'ticket_sequences', 'ticket_products', 'ticket_submissions']
  const records = async () => {
    const rows = {}
    for (const table of tables) rows[table] = (await db.admin.query('SELECT * FROM ??', [table]))[0]
    return rows
  }
  const empty = await records()
  let app
  async function interrupt(stopAt) {
    app = await launch(dir, config, stopAt)
    const marker = app.next()
    const lost = app.request('tickets', { ...draft, submissionId }).catch(error => error)
    assert.deepEqual(await marker, { stopAt, tickets: stopAt === 'before' ? 1 : 2 })
    await app.close()
    assert.ok((await lost) instanceof TypeError, 'The interrupted request must lose its response')
  }
  try {
    await interrupt('before')
    // Wait for the server to observe the lost connection and release the transaction.
    for (let i = 0; i < 100; i++) {
      const [[row]] = await db.admin.query("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER='test_host'")
      if (!row.n) break
      assert.ok(i < 99, 'Interrupted transaction still active')
      await wait(30)
    }
    assert.deepEqual(await records(), empty)
    console.log('PASS process stopped before commit, customer, ticket, identity and sequence rolled back')

    app = await launch(dir, config)
    link.setOnline(false)
    assert.equal((await app.request('tickets', { ...draft, submissionId })).status, 503)
    assert.deepEqual(await records(), empty)
    link.setOnline(true)
    const ticket = { ...draft, id: 'RECOVERY-ONE' }
    const create = () => app.request('tickets', ticket)
    const results = await Promise.all([create(), create()])
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
    const saved = await records()
    assert.equal(saved.tickets.length, 1)
    assert.equal(saved.customers.length, 1)
    assert.equal(saved.ticket_identities.length, 1)
    assert.equal((await create()).status, 409)
    assert.deepEqual(await records(), saved)
    console.log('PASS connection lost and restored in same API process, duplicate explicit ticket rejected')

    const quote = { ...newQuotation(), name: draft.name, number: 'P5E-1',
      signer: 'Test', signature: { sealed: true, strokes: [[[10, 10], [60, 30]]] } }
    Object.assign(quote.items[0], { name: 'Printer', price: '100', quantity: '2' })
    const save = () => app.request('quotations', { quote, revision: 0 })
    assert.deepEqual((await Promise.all([save(), save()])).map(r => r.status).sort(), [201, 409])
    const history = async () => {
      const result = await app.request('quotations/history', { term: 'P5E-1' })
      assert.equal(result.status, 200)
      assert.equal(result.data.rows.length, 1)
      return result.data.rows[0]
    }
    const original = await history()
    assert.deepEqual(original.quote.signature, quote.signature)
    await app.close()
    app = await launch(dir, config)
    assert.deepEqual(await history(), original)
    assert.equal((await save()).status, 409)
    assert.deepEqual(await history(), original)
    assert.deepEqual(await records(), saved)
    console.log('PASS signed quote, customer and ticket persist across API restart, duplicate quote rejected')
    await app.close()
    await interrupt('after')
    app = await launch(dir, config)
    const committed = await records()
    assert.equal(committed.tickets.length, 2)
    assert.equal(committed.customers.length, 1)
    assert.equal(committed.ticket_identities.length, 2)
    assert.equal(committed.ticket_sequences[0].lastNumber, 1)
    assert.deepEqual(await history(), original)
    console.log('PASS post-commit termination preserved the complete auto-numbered ticket')
    const retry = await app.request('tickets', { ...draft, submissionId })
    const after = await records()
    assert.equal(after.customers.length, 1)
    assert.equal(after.ticket_identities.length, after.tickets.length)
    console.log('Replay of auto-numbered ticket after lost response', retry.status,
      'additional tickets:', after.tickets.length - committed.tickets.length)
    assert.equal(after.tickets.length, committed.tickets.length, 'Replay created a duplicate auto-numbered ticket')
    assert.deepEqual(after, committed)
    assert.equal(retry.status, 200)
    assert.equal(retry.data.id, committed.tickets.find(row => row.id !== ticket.id).id)
    assert.equal(committed.ticket_submissions.length, 1)
    console.log('PASS restart returned the saved number and consumed no additional sequence or submission')
  } finally {
    await app?.close()
  }
}

async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'itech-p5e-'))
  try {
    await prepare(dir)
    const db = await database(dir)
    try {
      const link = await relay(db.users.test_host.port)
      try {
        await exercise(dir, db, link)
      } finally {
        await link.close()
      }
    } finally {
      await db.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.argv[2] === '--fixture' && process.send) await child()
else await run()
