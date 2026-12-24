import { approve, localSigning } from './agreements.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { stage, grantTeamTables } from './stage.mjs'
import { checkTeam } from './team.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { weekSegments, today, shiftDate } from '../../shared/tc/model.mjs'
import { browserTests } from './browser.mjs'

const zone = 'Asia/Kolkata'
const list = (id, name = id) => ({ type: 'new-list', id, name })
const task = (id, listId, extra = {}) => ({
  type: 'add-task',
  id,
  listId,
  title: id,
  notes: '',
  scope: 'work',
  priority: 'normal',
  due: null,
  repeat: 'none',
  schedule: null,
  ...extra,
})
const complete = (id, done = true) => ({ type: 'set-complete', id, done })
const star = (id) => ({ type: 'set-star', id, star: true })
const write = (expectedRevision, action) => ({ expectedRevision, action })

async function inventory(db, feature = false) {
  const rows = async (sql, ...args) => (await db.query(sql, args))[0]
  const tables = await rows(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY name',
  )
  const data = {}
  for (const { name } of tables)
    if (name.startsWith('tc_') === feature) {
      data[name] = [
        await rows('SHOW CREATE TABLE ??', name),
        await rows('SELECT * FROM ??', name),
      ]
    }
  if (!feature)
    for (const query of [
      'SHOW TRIGGERS',
      'SHOW EVENTS',
      'SHOW PROCEDURE STATUS WHERE Db="synthetic"',
      'SHOW FUNCTION STATUS WHERE Db="synthetic"',
    ])
      data[query] = await rows(query)
  return data
}

async function hostWorkflow(origin, setup = false) {
  async function api(path, method = 'GET', body) {
    if (path === 'tickets' && method === 'POST') {
      body = { ...body, agreement: await approve(origin, body) }
    }
    const headers = { 'content-type': 'application/json' }
    if (method === 'PATCH') headers['X-Record-Version'] = (await api(path)).editVersion
    if (path.endsWith('/report') && method === 'PUT') {
      const current = await fetch(origin + '/api/' + path)
      headers['X-Record-Version'] = current.headers.get('X-Record-Version')
    }
    const r = await fetch(origin + '/api/' + path, {
      method,
      headers,
      body: JSON.stringify(body),
    })
    assert.ok(r.ok, path + ' ' + r.status)
    if (r.status !== 204) return r.json()
  }
  if (setup) {
    const customer = {
      customer: 'SYNTH-1',
      name: 'Test fixture',
      mobile: '5550000123',
      email: 'fixture@example.test',
    }
    const imported = await api('customers/import', 'POST', {
      customers: [{ ...customer, gst: 'SYNTHETIC-GST' }],
    })
    assert.equal(imported.imported, 1)
    const repeated = { ...customer, name: "Test 'ம' ".repeat(24) }
    const duplicates = await api('customers/import', 'POST', {
      customers: Array(5000).fill(repeated),
    })
    assert.deepEqual(duplicates, { imported: 0, skipped: 5000 })
    await api('tickets', 'POST', {
      ...customer,
      id: 'T1',
      issue: 'Synthetic',
      date: '2026-12-03T12:00:00.000Z',
    })
    await api('tickets/T1', 'PATCH', { status: 'Completed', feedback: 'Test' })
    await api('tickets/T1/report', 'PUT', {
      date: '',
      serial: '',
      product: '',
      serviceType: '',
      action: 'Synthetic',
      recommendation: '',
      charges: '10',
      includeGST: true,
      engineer: 'other',
      otherEngineer: '',
    })
  }
  return Promise.all(
    ['health', 'customers', 'tickets', 'customers/1/history', 'tickets/T1/report'].map(
      (path) => api(path),
    ),
  )
}

function createClient(origin, sessions, member = randomUUID(), workspace = randomUUID()) {
  const auth = {
    member,
    workspace,
    zone,
    active: true,
    permissions: ['tc:read', 'tc:write'],
    binding: randomUUID(),
    csrf: randomUUID(),
  }
  const token = randomUUID()
  sessions.set('tc_test=' + token, auth)
  async function request(path, body, status = 200, custom = {}) {
    const headers = {
      Cookie: 'tc_test=' + token,
      Origin: origin,
      'Content-Type': 'application/json',
      'X-TC-Binding': auth.binding,
      'X-CSRF-Token': auth.csrf,
      ...custom,
    }
    const res = await fetch(origin + '/api/tc/' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    assert.equal(res.status, status, [path, body?.action?.type, res.status].join(' '))
    if (res.ok) return res.json()
  }
  const read = () => request('state')
  const send = (action, status = 200) =>
    read().then((s) => request('state', write(s.revision, action), status))
  return { auth, token, request, send, read }
}

async function migrateTest(db) {
  assert.equal(await migrate(db), 'disabled')
  assert.equal(await migrate(db, { enabled: 'true' }), 'disabled')
  assert.deepEqual(await inventory(db, true), {})
  await db.query('CREATE TABLE tc_collision (id INT)')
  await assert.rejects(migrate(db, { enabled: true }), /collision/)
  assert.deepEqual(Object.keys(await inventory(db, true)), ['tc_collision'])
  await db.query('DROP TABLE tc_collision')
  assert.equal(await migrate(db, { enabled: true }), 'created')
  const diff = await inventory(db, true)
  assert.deepEqual(Object.keys(diff), [
    'tc_lists',
    'tc_revisions',
    'tc_schema',
    'tc_stars',
    'tc_tasks',
  ])
  assert.equal(await migrate(db, { enabled: true }), 'unchanged')
  assert.deepEqual(await inventory(db, true), diff)
  await grantTeamTables(db)
  console.log('PASS off, collision, five isolated tables, repeat migration')
}

async function isolation(a, b, c) {
  await a.send(list('private'))
  await a.send(list('target'))
  await a.send(task('privateTask', 'private'))
  await a.send(task('child', 'private', { parentId: 'privateTask' }))
  await a.send(star('privateTask'))
  const original = await a.read()
  for (const client of [b, c]) {
    const { send, request, read } = client
    assert.deepEqual(await read(), { revision: 0, tasks: [], stars: [], lists: [] })
    await send(list('local'))
    await send(task('own', 'local'))
    assert.deepEqual(await request('search?q=private'), [])
    assert.deepEqual(await request('search?q=private&sort=az&statuses=Open'), [])
    assert.deepEqual((await request('state?sort=latest&statuses=Open')).ids, ['own'])
    await request('state?sort=invalid', null, 400)
    await request('search?q=own&priorities=invalid', null, 400)
    await request('state?sort=az&workspace=other', null, 400)
    await request('state?sort=az', null, 403, { 'X-TC-Binding': a.auth.binding })
    await request('tasks/privateTask', null, 404)
    await request('state?member=' + a.auth.member, null, 400)
    await request('state', null, 403, { 'X-TC-Binding': a.auth.binding })
    await request('state', null, 403, { Cookie: '' })
    for (const action of [
      star('privateTask'),
      complete('privateTask'),
      { type: 'remove-task', id: 'child' },
      { type: 'move-task', id: 'privateTask', listId: 'local' },
      { type: 'move-task', id: 'own', listId: 'private' },
      { type: 'move-task', id: 'own', listId: 'local', target: 'privateTask', before: true },
      { type: 'reorder-list', id: 'local', target: 'private', before: false },
      task('x', 'private'),
      task('x', 'local', { parentId: 'privateTask' }),
      { type: 'schedule', id: 'child', schedule: null },
    ])
      await send(action, 404)
    await send({ ...star('own'), actor: a.auth.member }, 400)
    await request(
      'state',
      { ...write(2, star('own')), workspace: a.auth.workspace, user: a.auth.member },
      400,
    )
    for (const invalid of [
      { 'X-CSRF-Token': '' },
      { 'X-CSRF-Token': a.auth.csrf },
      { Origin: '' },
      { Origin: 'http://127.0.0.1:1' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ])
      await request('state', write(2, star('own')), 403, invalid)
    client.auth.permissions = ['tc:read']
    await send(star('own'), 403)
    assert.equal((await read()).revision, 2)
    client.auth.active = false
    for (const path of ['availability', 'state', 'search?q=own', 'tasks/own'])
      await request(path, null, 403)
    client.auth.active = true
  }
  assert.deepEqual(await a.read(), original)
  await a.send(task('bad', 'target', { parentId: 'privateTask' }), 400)
  await a.send(task('bad', 'private', { parentId: 'child' }), 400)
  await a.send({ type: 'move-task', id: 'child', listId: 'target' }, 400)
  await a.send({ type: 'move-task', id: 'privateTask', listId: 'target', scope: 'personal' })
  const moved = await a.read()
  assert.ok(moved.tasks.every((t) => t.listId === 'target' && t.scope === 'personal'))
  await a.send({ type: 'remove-task', id: 'privateTask' })
  await a.request('tasks/child', null, 404)
  assert.deepEqual(await a.request('search?q=child'), [])
  await a.send(star('child'), 404)
  console.log(
    'PASS two members, two workspaces, scoped actions, search, open, revocation, CSRF, parent rules',
  )
}

async function recurrence(client) {
  const { send, read, request } = client
  await send(task('repeat', 'target', { repeat: 'monthly', due: '2028-01-31' }))
  await send({ ...complete('repeat'), successorId: 'injected' }, 400)
  const body = write((await read()).revision, complete('repeat'))
  const results = await Promise.allSettled([request('state', body), request('state', body)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.actual, 409)
  await request('state', body, 409)
  await send(complete('repeat', false))
  await send(complete('repeat'))
  const state = await read()
  assert.equal(state.tasks.length, 2)
  assert.equal(state.tasks[1].due, '2028-02-29')
  for (const date of ['2026-03-08', '2026-11-01']) {
    const schedule = { date, start: 90, duration: 120 }
    const t = task(date, 'target', { schedule, repeat: 'daily' })
    await send(t)
    const s = await send(complete(date))
    const seg = weekSegments(s, shiftDate(date, 1), 1)[0]
    assert.equal(seg.start, 90)
    assert.equal(seg.end, 210)
  }
  console.log(
    'PASS stale revision and concurrent replay, single successor, leap date, wall-clock DST dates',
  )
}

await stage(async ({ host, admin, hostPool, featurePool, serve }) => {
  const signing = await localSigning(serve, hostPool)
  const before = await serve(url => host.before(hostPool, { signatures: signing(url) }))
  const baseline = await hostWorkflow(before.origin, true)
  const original = await inventory(admin)
  const sessions = new Map()
  let on = false
  const toggle = (value) => {
    on = value
  }
  let revokeDuringWrite = false
  function resolveAccess(req) {
    const session = sessions.get(req.headers.cookie)
    if (revokeDuringWrite && req.method === 'POST') {
      revokeDuringWrite = false
      sessions.delete(req.headers.cookie)
    }
    return session
  }
  const settings = (origin) => ({
    origin,
    pool: featurePool,
    enabled: () => on,
    resolveAccess,
  })
  const { origin } = await serve((origin) => host.after(hostPool, settings(origin)))
  const newClient = (...args) => createClient(origin, sessions, ...args)
  const a = newClient(),
    b = newClient(undefined, a.auth.workspace),
    c = newClient(a.auth.member)
  await a.request('availability', null, 404)
  await migrateTest(admin)
  await assert.rejects(featurePool.query('SELECT * FROM tickets'), {
    code: 'ER_TABLEACCESS_DENIED_ERROR',
  })
  await assert.rejects(hostPool.query('SELECT * FROM tc_tasks'), {
    code: 'ER_TABLEACCESS_DENIED_ERROR',
  })
  toggle(true)
  const empty = await inventory(admin, true)
  assert.equal((await a.request('availability')).zone, zone)
  await a.read()
  assert.deepEqual(await inventory(admin, true), empty)
  const temporary = newClient()
  revokeDuringWrite = true
  await temporary.request('state', write(0, list('temporary')), 403)
  assert.deepEqual(await inventory(admin, true), empty)
  console.log('PASS mid-transaction revocation rolls back')
  const team = await serve((base) =>
    host.team(hostPool, { pool: featurePool, port: new URL(base).port }),
  )
  await checkTeam(team.origin)
  const [[retained]] = await admin.query(
    `SELECT COUNT(*) AS total FROM tc_tasks t
     JOIN tc_stars s ON s.workspace=t.workspace AND s.member_ref=t.member_ref AND s.task_id=t.id
     WHERE t.list_id='team' AND t.id='shared' AND JSON_VALUE(t.details,'$.deletedAt') IS NOT NULL`,
  )
  assert.equal(retained.total, 1)
  await isolation(a, b, c)
  await recurrence(a)
  const db = await hostPool.getConnection()
  try {
    await db.beginTransaction()
    // Keep the fixture's outer rollback while production code opens a nested unit of work.
    db.getConnection = async () => ({
      connection: db.connection,
      destroy: db.destroy.bind(db),
      execute: db.execute.bind(db),
      query: db.query.bind(db),
      beginTransaction: () => db.query('SAVEPOINT edit'),
      commit: () => db.query('RELEASE SAVEPOINT edit'),
      rollback: () => db.query('ROLLBACK TO SAVEPOINT edit'),
      release() {},
    })
    const test = await serve((o) => host.after(db, settings(o)))
    const ticket = await (await fetch(test.origin + '/api/tickets/T1')).json()
    const result = await fetch(test.origin + '/api/tickets/T1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Record-Version': ticket.editVersion },
      body: JSON.stringify({ status: 'Pending' }),
    })
    assert.equal((await result.json()).status, 'Pending')
    assert.equal((await hostWorkflow(test.origin))[2][0].status, 'Pending')
  } finally {
    await db.rollback()
    db.release()
  }
  assert.deepEqual(await hostWorkflow(origin), baseline)
  async function uiClient() {
    const user = newClient()
    for (const name of ['One', 'Two', 'Three', 'Four', 'Five', 'Six'])
      await user.send(list(name))
    const date = today(zone)
    await user.send(task('due', 'One', { due: date, title: 'Exact match' }))
    await user.send(star('due'))
    await user.send(
      task('timed', 'Two', {
        title: 'Exact match',
        schedule: { date, start: 1380, duration: 60 },
      }),
    )
    await user.send(task('all', 'One', { schedule: { date, start: null, duration: null } }))
    await user.send(
      { type: 'schedule', id: 'timed', schedule: { date, start: 1320, duration: 90 } },
      400,
    )
    await user.send(task('timed', 'One'), 400)
    assert.equal(weekSegments(await user.read(), date, 1).length, 2)
    return { user, date }
  }
  await browserTests({ origin, toggle, uiClient, baselineOrigin: before.origin })
  const final = await inventory(admin, true)
  assert.equal(await migrate(admin, { enabled: true }), 'unchanged')
  toggle(false)
  for (const path of ['availability', 'state', 'tasks/repeat', 'search?q=repeat'])
    await a.request(path, null, 404)
  await a.request('state', write(0, star('repeat')), 404)
  assert.equal(await migrate(admin, { enabled: on }), 'disabled')
  assert.deepEqual(await inventory(admin, true), final)
  assert.deepEqual(await inventory(admin), original)
  assert.deepEqual(await hostWorkflow(origin), baseline)
  console.log(
    'PASS off/on/off, retained feature rows, unchanged host DDL, data, API responses',
  )
})
