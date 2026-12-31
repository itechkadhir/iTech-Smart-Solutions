import assert from 'node:assert/strict'
import { quickDate } from '../../backend/tc/r2Operations.mjs'
import { r2Identity } from '../../backend/tc/r2Access.mjs'
import { shiftDate, today, weekSegments } from '../../shared/tc/model.mjs'
import { inventory } from './stage.mjs'
import { client, prepareR2Storage, request, stageR2 } from './tcR2Stage.mjs'

const list = id => ({ type: 'new-list', id, name: id })
const task = (id, fields = {}) => ({
  type: 'add-task', id, title: id, notes: 'Fixture', listId: 'visits', scope: 'work',
  priority: 'normal', due: null, schedule: null, repeat: 'none', ...fields,
})
const timed = (start = 1410, duration = 90) => ({ date: '2028-02-29', start, duration })
const hold = (fields = {}) => ({
  type: 'save-hold', id: 'block', title: 'Reservation', schedule: timed(), ...fields,
})
const remind = (id, minute = 0) => ({ type: 'set-reminder', id, date: '2028-02-29', minute })
const item = (state, id) => state.tasks.find(t => t.id === id)

// Keep the last server-confirmed revision. Failure paths must not advance it.
async function editor(api) {
  let state = await api.read()
  return {
    get state() { return state },
    async save(action) {
      const next = await api.save(state.revision, action)
      assert.equal(next.revision, state.revision + 1)
      state = next
      return next
    },
    refuse: (action, status = 400) => api.save(state.revision, action, status),
    verify: async () => {
      // Stars form a set. SQL ordering can differ from insertion order.
      const ordered = value => ({ ...value, stars: [...value.stars].sort() })
      assert.deepEqual(ordered(await api.read()), ordered(state))
    },
  }
}

async function tasks(api, edits) {
  const { save, refuse, verify } = edits
  await save(list('visits'))
  await save(list('other'))
  await save(task('one', { due: '2028-01-31' }))
  await save(task('three'))
  await save(task('two', { afterId: 'one' }))
  assert.deepEqual(edits.state.tasks.map(t => t.id), ['one', 'two', 'three'])
  await save(task('child', { parentId: 'one' }))
  await save(task('sibling', { parentId: 'one', afterId: 'child' }))
  await refuse(task('x', { parentId: 'one', afterId: 'three' }))
  await refuse(task('x', { afterId: 'two', scope: 'personal' }))
  await refuse(task('x', { afterId: 'two', listId: 'other' }))
  await refuse(task('x', { afterId: 'absent' }), 404)
  await refuse(task('x', { parentId: 'child' }))
  await refuse({ type: 'rename-task', id: 'one', title: ' ' })
  await refuse({ type: 'rename-task', id: 'one', title: 'x'.repeat(161) })
  const title = 'Inspect adapter'
  await save({ type: 'rename-task', id: 'one', title: '  ' + title + '  ' })
  assert.equal(item(edits.state, 'one').title, title)
  assert.deepEqual((await api.send('search?q=inspect+visits')).map(t => t.id), ['one'])
  assert.equal(item(await api.send('tasks/one'), 'one').title, title)
  await save({ type: 'move-task', id: 'one', listId: 'other', scope: 'personal' })
  for (const id of ['one', 'child', 'sibling']) {
    assert.equal(item(edits.state, id).listId, 'other')
    assert.equal(item(edits.state, id).scope, 'personal')
  }
  await refuse({ type: 'move-task', id: 'child', listId: 'visits' })
  await refuse({ type: 'move-task', id: 'two', listId: 'private' }, 404)
  await verify()
  console.log('PASS anchored inserts, inline rename, search, deep links, parent and destination rules')
}

async function remindersAndRepeat(api, edits) {
  const { save, refuse, verify } = edits
  await refuse(remind('one', 1440))
  await refuse(remind('one', 0.5))
  await refuse({ ...remind('one'), date: '2027-02-29' })
  await refuse({ ...remind('one'), date: '9999-12-29' })
  await save(remind('one', 90))
  await save(remind('two', 1439))
  await save(remind('one', 0))
  await save({ type: 'clear-reminder', id: 'two' })
  assert.equal(item(edits.state, 'two').reminder, undefined)
  assert.equal(item(edits.state, 'one').reminder.minute, 0)
  assert.equal(item(edits.state, 'one').schedule, null)
  await refuse({ type: 'set-repeat', id: 'two', repeat: 'weekly' })
  await refuse({ type: 'set-repeat', id: 'one', repeat: 'yearly' })
  await save({ type: 'set-repeat', id: 'one', repeat: 'monthly' })
  await save({ type: 'set-star', id: 'one', star: true })
  const complete = { type: 'set-complete', id: 'one', done: true }
  const previous = edits.state.revision
  await save(complete)
  await api.save(previous, complete, 409)
  await save({ ...complete, done: false })
  await save(complete)
  const matches = edits.state.tasks.filter(t => t.title === 'Inspect adapter')
  assert.equal(matches.length, 2)
  const successor = matches.find(t => t.id !== 'one')
  assert.equal(successor.due, '2028-02-29')
  assert.equal(successor.listId, 'other')
  assert.equal(successor.reminder, undefined)
  assert.ok(edits.state.stars.includes(successor.id))
  assert.equal(item(edits.state, 'one').reminder.minute, 0)
  assert.ok(!('successorId' in item(edits.state, 'one')))
  await verify()
  console.log('PASS selected reminder, leap date, recurrence, no reminder copied or duplicate successor')
}

async function schedules(api, edits) {
  const { save, refuse, verify } = edits
  assert.equal(quickDate('2028-02-28', 'week'), '2028-03-06')
  assert.equal(quickDate('2028-02-27', 'week'), '2028-02-28')
  const schedule = { type: 'schedule', id: 'two', schedule: timed() }
  await save(schedule)
  await refuse({ ...schedule, schedule: timed(60, 120) })
  await refuse({ ...schedule, intent: 'unknown' })
  await save({ ...schedule, intent: 'edit', schedule: timed(1410, 120) })
  await save({ ...schedule, intent: 'move', schedule: timed(1380, 120) })
  const segments = weekSegments(edits.state, '2028-02-29', 2)
  assert.deepEqual(segments.map(s => [s.task.id, s.start, s.end]), [['two', 1380, 1440], ['two', 0, 60]])
  await save(remind('two'))
  await save({ type: 'clear-reminder', id: 'two' })
  assert.deepEqual(item(edits.state, 'two').schedule, timed(1380, 120))
  for (const preset of ['tomorrow', 'day-after', 'week']) {
    const base = today(api.policy.zone)
    await save({ type: 'quick-schedule', id: 'two', preset })
    assert.deepEqual(item(edits.state, 'two').schedule,
      { date: quickDate(base, preset), start: 420, duration: 120 })
  }
  await refuse({ type: 'quick-schedule', id: 'two', preset: 'today' })
  await save({ ...schedule, schedule: timed(null, null) })
  assert.deepEqual(item(edits.state, 'two').schedule, timed(null, null))
  await save({ type: 'quick-schedule', id: 'three', preset: 'tomorrow' })
  assert.deepEqual(item(edits.state, 'three').schedule,
    { date: shiftDate(today(api.policy.zone), 1), start: 420, duration: 30 })
  await save({ type: 'set-repeat', id: 'three', repeat: 'daily' })
  await refuse({ type: 'schedule', id: 'three', schedule: null })
  await verify()
  console.log('PASS timed moves, duration edits, midnight, all day, quick dates and repeat boundaries')
}

async function holds(api, edits) {
  const { save, refuse, verify } = edits
  const tasksBefore = edits.state.tasks
  await refuse(hold({ title: '   ' }))
  await refuse(hold({ schedule: timed(null, null) }))
  await refuse(hold({ schedule: timed(0, 1441) }))
  await refuse(hold({ schedule: { ...timed(), date: '2028-02-31' } }))
  await refuse(hold({ schedule: { ...timed(), workspace: 'x' } }))
  await refuse(hold({ intent: 'edit' }), 404)
  await save(hold())
  await refuse(hold({ intent: 'move', schedule: timed(0, 1) }))
  await save(hold({ intent: 'move', schedule: timed(0) }))
  await save(hold({ intent: 'edit', title: 'Overnight', schedule: timed(1380, 120) }))
  await save(hold({ id: 'second' }))
  await save({ type: 'remove-hold', id: 'second' })
  await refuse({ type: 'remove-hold', id: 'second' }, 404)
  assert.deepEqual(edits.state.holds, [{ id: 'block', title: 'Overnight', schedule: timed(1380, 120) }])
  assert.deepEqual(edits.state.tasks, tasksBefore)
  assert.deepEqual(await api.send('search?q=Overnight'), [])
  const projected = await api.send('state?sort=latest')
  assert.deepEqual(projected.board.holds, edits.state.holds)
  assert.ok(!projected.ids.includes('block'))
  assert.deepEqual((await api.send('tasks/two')).holds, edits.state.holds)
  await api.send('tasks/block', { status: 404 })
  await verify()
  console.log('PASS holds are independent, timed, editable and removable without duplicate tasks')
}

async function isolate(origin, signIn, owner, edits) {
  const changes = [
    { type: 'rename-task', id: 'one', title: 'Denied' }, remind('one'),
    { type: 'clear-reminder', id: 'one' }, { type: 'set-repeat', id: 'one', repeat: 'weekly' },
    { type: 'quick-schedule', id: 'one', preset: 'week' }, { type: 'remove-hold', id: 'block' },
    hold({ intent: 'edit' }), hold({ intent: 'move' }),
  ]
  for (const identity of [signIn(1, 0), signIn(0, 1)]) {
    const outsider = await client(origin, identity.cookie)
    for (const change of changes) await outsider.save(0, change, 404)
    await outsider.send('tasks/one', { status: 404 })
    assert.deepEqual(await outsider.send('search?q=inspect'), [])
    const own = await outsider.save(0, hold({ title: 'Private hold' }))
    assert.deepEqual(own.tasks, [])
    assert.deepEqual(own.lists, [])
    assert.equal(own.holds.length, 1)
    assert.equal(own.holds[0].title, 'Private hold')
    await outsider.save(1, list('visits'))
    await outsider.save(2, task('one'))
    await outsider.save(3, remind('one', 333))
    assert.equal(item(await outsider.read(), 'one').reminder.minute, 333)
    await outsider.save(4, { type: 'clear-reminder', id: 'one' })
    await outsider.save(5, { type: 'remove-hold', id: 'block' })
    await edits.verify()
  }
  const reader = await client(origin, signIn(0, 0, ['tc:read']).cookie)
  for (const change of changes) await reader.save(edits.state.revision, change, 403)
  await edits.refuse({ ...remind('one'), actor: 'other' })
  await edits.refuse(hold({ member: 'other' }))
  await owner.save(edits.state.revision, hold(), 403, { 'X-CSRF-Token': '' })
  await owner.save(edits.state.revision, remind('one'), 403, { Origin: 'http://127.0.0.1:9' })
  await edits.verify()
  console.log('PASS cross-workspace and cross-member denials, same local IDs isolated, read-only and CSRF')
}

async function concurrent(origin, api, revision) {
  const post = async action => {
    const response = await fetch(origin + '/api/tc/state', {
      method: 'POST', redirect: 'error',
      headers: { Origin: origin, Cookie: api.cookie, 'Content-Type': 'application/json',
        'X-TC-Binding': api.policy.binding, 'X-CSRF-Token': api.policy.csrf },
      body: JSON.stringify({ expectedRevision: revision, action }),
    })
    await response.json()
    return response.status
  }
  const replay = hold({ id: 'parallel' })
  assert.deepEqual((await Promise.all([post(replay), post(replay)])).sort(), [200, 409])
  const state = await api.read()
  assert.equal(state.revision, revision + 1)
  assert.equal(state.holds.filter(h => h.id === 'parallel').length, 1)
  return state
}

await stageR2(async ({ admin, hostPool, featurePool, signIn, start, resolveSession }) => {
  const original = await inventory(admin)
  await prepareR2Storage(admin, hostPool, featurePool)
  const legacy = await client(await start({ r2: 'false' }))
  const before = await legacy.read()
  for (const action of [hold(), remind('one'), task('x', { afterId: 'one' }),
    { type: 'quick-schedule', id: 'one', preset: 'week' }, { type: 'rename-task', id: 'x', title: 'x' }])
    await legacy.save(before.revision, action, 400)
  assert.ok(!('holds' in before))

  let revoke = false
  const origin = await start({
    resolveSession(req) {
      const session = resolveSession(req)
      if (revoke && req.method === 'POST') {
        revoke = false
        const authorized = { ...session }
        session.active = false
        return authorized
      }
      return session
    },
  })
  const identity = signIn(0, 0)
  const owner = await client(origin, identity.cookie)
  const edits = await editor(owner)
  await tasks(owner, edits)
  await remindersAndRepeat(owner, edits)
  await schedules(owner, edits)
  await holds(owner, edits)
  await isolate(origin, signIn, owner, edits)
  await edits.save(remind('child', 100))
  await edits.save({ type: 'remove-task', id: 'one' })
  await edits.refuse(remind('child'), 404)
  await edits.refuse({ type: 'clear-reminder', id: 'child' }, 404)
  await edits.refuse(task('x', { afterId: 'child' }), 404)
  await owner.send('tasks/child', { status: 404 })
  await edits.save(remind('two', 300))
  await edits.save({ type: 'rename-task', id: 'two', title: 'Updated with reminder' })
  assert.equal(item(edits.state, 'two').reminder.minute, 300)
  const saved = await concurrent(origin, owner, edits.state.revision)
  const rows = await inventory(admin, true)
  const auth = r2Identity(identity.session)
  const [[{ embedded }]] = await admin.execute(
    "SELECT COUNT(*) embedded FROM tc_tasks WHERE workspace=? AND member_ref=? AND JSON_EXTRACT(details,'$.reminder') IS NOT NULL",
    [auth.workspace, auth.member])
  assert.equal(embedded, 0)
  for (const action of [remind('two', 777), { type: 'remove-hold', id: 'block' }]) {
    const session = signIn(0, 0)
    const api = await client(origin, session.cookie)
    revoke = true
    await api.save(saved.revision, action, 403)
    assert.deepEqual(await inventory(admin, true), rows)
  }
  const reopened = await client(await start(), signIn(0, 0).cookie)
  assert.deepEqual(await reopened.read(), saved)
  assert.equal(item(saved, 'two').reminder.minute, 300)
  assert.equal(item(saved, 'child'), undefined)
  await request(origin, 'state', { policy: legacy.policy, cookie: legacy.cookie, status: 403 })
  assert.deepEqual(await legacy.read(), before)
  assert.deepEqual(await inventory(admin), original)
  console.log('PASS hidden descendants, concurrent replay, revoked writes, reopen, R1 and host inventory')
})
