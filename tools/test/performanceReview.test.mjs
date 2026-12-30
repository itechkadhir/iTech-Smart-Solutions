import assert from 'node:assert/strict'
import test from 'node:test'
import { breakdown } from './performanceReview.mjs'
import { profileReads } from './performanceProfile.mjs'

const sample = (ms, wait, summary) => ({
  name: 'dashboard',
  ms,
  profile: { wait, checkouts: 2, statements: { summary, recent: 1 } },
})

test('Database time includes all statements and the wait share uses total elapsed time', () => {
  const report = breakdown([
    sample(100, 20, 75),
    sample(300, 240, 50),
    { name: 'dashboard', error: 'timeout', ms: 30000 },
    { name: 'tasks', ms: 10 },
  ])
  assert.deepEqual(Object.keys(report), ['dashboard'])
  const { requests, waitPercent, wait, database, main, checkouts } = report.dashboard
  assert.equal(requests, 2)
  assert.equal(waitPercent, 65)
  assert.deepEqual(wait, { mean: 130, p95: 240 })
  assert.deepEqual(database, { mean: 63.5, p95: 76 })
  assert.deepEqual(main, { mean: 62.5, p95: 75 })
  assert.deepEqual(checkouts, [2])
})

test('Shared results count towards latency without duplicating database time', () => {
  const follower = { name: 'dashboard', ms: 190, profile: { shared: true, wait: 0, statements: {}, checkouts: 0 } }
  const { dashboard } = breakdown([sample(100, 20, 70), follower])
  assert.equal(dashboard.shared, 1)
  assert.equal(dashboard.p95, 190)
  assert.equal(dashboard.waitPercent, 20)
  assert.throws(() => breakdown([follower]), /Missing database timing/)
})

test('Profiling rejects incomplete or double-counted measurements', () => {
  assert.throws(() => breakdown([sample(100, 0, undefined)]), /Incomplete timing/)
  assert.throws(() => breakdown([sample(100, 60, 60)]), /Double-counted/)
})

test('A queued checkout is attributed to its caller even when another request releases it', async () => {
  const queue = []
  const pool = {
    pool: { getConnection: callback => queue.push(callback) },
    query() {
      return new Promise(resolve => this.pool.getConnection(() => resolve()))
    },
    execute() {},
    getConnection() {},
  }
  const { middleware } = profileReads(pool)
  const start = (route, sql) => new Promise((resolve, reject) => {
    let timing
    const response = {
      set(key, value) { timing = JSON.parse(value) },
      json() { resolve(timing) },
    }
    middleware({ get: () => route }, response, () => {
      pool.query(sql).then(() => response.json(), reject)
    })
  })
  const first = start('dashboard', 'SELECT MIN(date) AS date FROM tickets')
  const second = start('quotations', 'SELECT id FROM quotation_records')
  middleware({ get: () => 'ticketNumber' }, { json() {} }, () => {
    queue.pop()()
    queue.pop()()
  })
  const [dashboard, quotations] = await Promise.all([first, second])
  assert.deepEqual(Object.keys(dashboard.statements), ['summary'])
  assert.deepEqual(Object.keys(quotations.statements), ['quotationPage'])
  assert.equal(dashboard.checkouts, 1)
  assert.equal(quotations.checkouts, 1)
})
