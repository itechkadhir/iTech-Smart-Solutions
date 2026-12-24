import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mock } from 'node:test'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as pause } from 'node:timers/promises'
import { migrate } from '../../backend/tc/migration.mjs'
import { board } from '../../backend/tc/store.mjs'
import { stage, grantTeamTables } from './stage.mjs'

const round = (n) => Math.round(n * 10) / 10
function percentile(samples, p) {
  const sorted = [...samples].sort((a, b) => a - b)
  return round(sorted[Math.ceil(samples.length * p) - 1])
}

// Measure only the fixture pools. Never record SQL parameters, cookies or bodies.
function instrument(pool) {
  const waits = []
  const holds = []
  let loads = 0
  let queued = 0
  pool.on('enqueue', () => queued++)
  return {
    async getConnection() {
      const start = performance.now()
      const db = await pool.getConnection()
      const acquired = performance.now()
      waits.push(acquired - start)
      return new Proxy(db, {
        get(target, key) {
          if (typeof target[key] !== 'function') return target[key]
          return (...args) => {
            if (key === 'release') holds.push(performance.now() - acquired)
            if (key === 'execute' && args[0].includes('FROM tc_tasks')) loads++
            return target[key](...args)
          }
        },
      })
    },
    drain() {
      assert.equal(holds.length, waits.length)
      const result = {
        queued,
        loads,
        wait95: percentile(waits, 0.95),
        hold95: percentile(holds, 0.95),
      }
      waits.length = holds.length = queued = loads = 0
      return result
    },
  }
}

function user(workspace, board) {
  return {
    workspace,
    board,
    member: randomUUID(),
    binding: randomUUID(),
    csrf: randomUUID(),
    zone: 'Asia/Kolkata',
    permissions: ['tc:read', 'tc:write'],
    active: true,
  }
}

async function seed(db, { workspace, board }, count, label) {
  const owner = [workspace, board]
  await db.execute('INSERT INTO tc_revisions VALUES (?,?,1)', owner)
  await db.execute("INSERT INTO tc_lists VALUES (?,?,'list',0,?)", [...owner, label])
  for (let i = 0; i < count; i += 100) {
    const rows = Array.from({ length: Math.min(100, count - i) }, (_, offset) => {
      const n = i + offset
      const task = {
        title: label + ' ' + n,
        notes: 'Sample',
        scope: 'work',
        priority: 'normal',
        repeat: 'none',
        due: null,
        schedule: null,
        parentId: null,
        completedAt: null,
        deletedAt: null,
        successorId: null,
      }
      return [...owner, 'task-' + n, 'list', n, JSON.stringify(task)]
    })
    await db.query('INSERT INTO tc_tasks VALUES ?', [rows])
  }
}

async function exercise(label, pool, clients, rounds, action) {
  const times = []
  const delay = monitorEventLoopDelay({ resolution: 10 })
  delay.enable()
  const start = performance.now()
  let conflicts = 0
  try {
    for (let i = 0; i < rounds; i++) {
      const statuses = await Promise.all(
        clients.map(async (client, index) => {
          const begin = performance.now()
          const response = await action(client, i, index)
          times.push(performance.now() - begin)
          return response.status
        }),
      )
      conflicts += statuses.filter((code) => code === 409).length
      await pause(20)
    }
  } finally {
    delay.disable()
  }
  const seconds = (performance.now() - start) / 1000
  const data = {
    n: times.length,
    p50: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    usefulPerSec: round((times.length - conflicts) / seconds),
    conflicts,
    loopMax: round(delay.max / 1e6),
    ...pool.drain(),
  }
  console.log(label, JSON.stringify(data))
  return data
}

async function imports(origin, admin, pool) {
  const customers = Array.from({ length: 5000 }, (_, n) => ({
    name: 'Fixture ' + n,
    mobile: String(1000000000 + n),
    address: 'A'.repeat(945),
  }))
  const body = JSON.stringify({ customers })
  const bytes = Buffer.byteLength(body)
  assert.ok(bytes > 0.95 * 5 * 1024 ** 2 && bytes < 5 * 1024 ** 2)
  for (const replay of [false, true]) {
    const start = performance.now()
    const response = await fetch(origin + '/api/customers/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    assert.equal(response.status, 200)
    const { imported, skipped } = await response.json()
    assert.equal(imported, replay ? 0 : customers.length)
    assert.equal(imported + skipped, customers.length)
    const [[row]] = await admin.query('SELECT COUNT(*) AS total FROM customers')
    assert.equal(row.total, customers.length)
    console.log(replay ? 'Replay' : 'Import', {
      bytes,
      verifiedMs: round(performance.now() - start),
      ...pool.drain(),
    })
  }
}

// Compare the store paths on the very same connections, alternating order.
// Keep client serialization, HTTP and request validation in the separate API trials.
async function compareSnapshots(pool, users) {
  const pendingReads = new Map()
  const results = { individual: [], shared: [] }
  for (let i = 0; i < 6; i++) {
    const modes = i % 2 ? ['shared', 'individual'] : ['individual', 'shared']
    for (const mode of modes) {
      const options = mode === 'shared' ? { pendingReads } : {}
      const start = performance.now()
      const snapshots = await Promise.all(
        users.map((identity) => board(pool, identity, null, async () => {}, options)),
      )
      const ms = performance.now() - start
      const { loads, wait95 } = pool.drain()
      assert.equal(pendingReads.size, 0)
      for (const [index, data] of snapshots.entries()) {
        assert.equal(data.revision, 1)
        assert.equal(data.tasks.length, 2000)
        assert.deepEqual(data.stars, ['task-' + index])
      }
      results[mode].push({ ms, loads, wait95 })
    }
  }
  for (const [mode, runs] of Object.entries(results)) {
    console.log('Store', mode, {
      batches: runs.length,
      batchMedianMs: percentile(
        runs.map((r) => r.ms),
        0.5,
      ),
      taskReads: runs.reduce((sum, r) => sum + r.loads, 0),
      medianBatchWait95Ms: percentile(
        runs.map((r) => r.wait95),
        0.5,
      ),
    })
  }
}

async function checkBoardGrowth(admin, pool) {
  const owner = user(randomUUID(), 'churn')
  await seed(admin, owner, 1, 'Session churn')
  let revision = 1
  const read = identity => board(pool, identity, null, async () => {})
  // Simulate replacing session identities. The star table has no age column.
  for (let batch = 1; batch <= 3; batch++) {
    for (let i = 0; i < 10; i++) {
      const actor = user(owner.workspace, owner.board)
      assert.deepEqual((await read(actor)).stars, [])
      const state = await board(pool, actor, {
        expectedRevision: revision, action: { type: 'set-star', id: 'task-0', star: true },
      }, async () => {})
      assert.deepEqual(state.stars, ['task-0'])
      revision = state.revision
    }
    const [[{ retained }]] = await admin.execute(
      'SELECT COUNT(*) AS retained FROM tc_stars WHERE workspace=? AND member_ref=?',
      [owner.workspace, owner.board],
    )
    console.log('Session replacement', { actors: batch * 10, retained })
    assert.equal(retained, batch * 10)
  }

  const capacity = user(randomUUID(), 'capacity')
  await seed(admin, capacity, 1999, 'Capacity')
  const add = (expectedRevision, id) => board(pool, capacity, {
    expectedRevision,
    action: { type: 'add-task', id, title: id, listId: 'list', notes: '', scope: 'work',
      priority: 'normal', repeat: 'none', due: null, schedule: null },
  }, async () => {})
  const warning = mock.method(console, 'warn')
  try {
    assert.equal((await add(1, 'last')).tasks.length, 2000)
    await assert.rejects(add(2, 'excess'), { tcStatus: 422 })
    const unchanged = await read(capacity)
    assert.equal(unchanged.tasks.length, 2000)
    assert.equal(unchanged.revision, 2)
    assert.ok(warning.mock.calls.some(({ arguments: [message] }) =>
      message === JSON.stringify({ event: 'board-near-capacity', tasks: 2000, lists: 1 })))
  } finally {
    warning.mock.restore()
  }
  console.log('PASS session isolation, capacity warning and rollback at the task limit')
}

async function run({ admin, host, hostPool, featurePool, serve }) {
  const [[db]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(db.name, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const pool = instrument(featurePool)
  const directory = instrument(hostPool)
  const sessions = new Map()
  let sessionStoreOnline = true
  const { origin } = await serve((origin) =>
    host.after(directory, {
      origin,
      pool,
      enabled: () => true,
      resolveAccess(req) {
        if (!sessionStoreOnline) throw Error('Synthetic session store unavailable')
        return sessions.get(req.headers.cookie)
      },
    }),
  )
  function client(identity) {
    const cookie = 'test=' + randomUUID()
    sessions.set(cookie, identity)
    return async (path, body, allowed = [200]) => {
      const result = await fetch(origin + '/api/tc/' + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          cookie,
          origin,
          'Content-Type': 'application/json',
          'X-TC-Binding': identity.binding,
          'X-CSRF-Token': identity.csrf,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.ok(allowed.includes(result.status), 'Unexpected status ' + result.status)
      return { status: result.status, data: await result.json() }
    }
  }

  const workspace = randomUUID()
  const shared = Array.from({ length: 10 }, () => user(workspace, 'shared'))
  await seed(admin, shared[0], 2000, 'Team')
  const clients = shared.map(client)
  for (const [index, identity] of shared.entries()) {
    await admin.execute('INSERT INTO tc_stars VALUES (?,?,?,?)', [
      workspace,
      identity.board,
      identity.member,
      'task-' + index,
    ])
  }
  const separate = []
  for (let i = 0; i < 10; i++) {
    const identity = user(i % 2 ? randomUUID() : workspace, i % 2 ? 'shared' : 'other-' + i)
    await seed(admin, identity, 10, 'Other ' + i)
    separate.push(client(identity))
  }
  await Promise.all(separate.slice(0, 5).map((call) => call('state')))
  pool.drain()
  const read = async (call, round, index) => {
    const response = await call(round % 2 ? 'tasks/task-1' : 'state')
    assert.equal(response.data.tasks.length, 2000)
    assert.deepEqual(response.data.stars, ['task-' + index])
    return response
  }
  const repeated = await exercise('One reader', pool, clients.slice(0, 1), 5, read)
  assert.equal(repeated.loads, 1)
  await exercise('Concurrent readers', pool, clients, 4, read)
  await exercise('Concurrent searches', pool, clients, 4, async (call) => {
    const result = await call('search?q=team%201999')
    assert.equal(result.data[0].id, 'task-1999')
    return result
  })
  await compareSnapshots(pool, shared)
  const mixed = await Promise.all(separate.map((call) => call('tasks/task-1')))
  for (const [index, response] of mixed.entries()) {
    assert.equal(response.data.tasks[0].title, 'Other ' + index + ' 0')
  }
  assert.equal(pool.drain().loads, separate.length)
  const change = (revision) => ({
    expectedRevision: revision,
    action: { type: 'set-star', id: 'task-9', star: revision % 2 === 1 },
  })
  await exercise('Independent edits', pool, separate, 3, async (call, i, index) => {
    const result = await call('state', change(i + 1))
    assert.equal(result.data.lists[0].name, 'Other ' + index)
    assert.equal(result.data.revision, i + 2)
    return result
  })
  const collision = await exercise('Competing edits', pool, clients, 3, (call, i) =>
    call('state', change(i + 1), [200, 409]),
  )
  assert.equal(collision.conflicts, 27)
  assert.equal((await clients[0]('state')).data.revision, 4)
  shared[1].active = false
  await clients[1]('state', null, [403])
  sessionStoreOnline = false
  await clients[0]('state', null, [503])
  sessionStoreOnline = true
  assert.equal((await clients[0]('state')).data.revision, 4)
  await checkBoardGrowth(admin, featurePool)
  await imports(origin, admin, directory)
  console.log(
    'PASS scoped reads, private stars, revision conflicts, revocation and import replay',
  )
}

await stage(run, { connectionLimit: 5 })
