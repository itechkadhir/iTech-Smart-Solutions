import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { migrate, migrateR2 } from '../../backend/tc/migration.mjs'
import { r2Identity } from '../../backend/tc/r2Access.mjs'
import { inventory } from './stage.mjs'
import { stageR2, client, request, prepareR2Storage } from './tcR2Stage.mjs'

const enabled = { enabled: true }
const list = { type: 'new-list', id: 'visits', name: 'Visits' }
const task = {
  type: 'add-task', id: 'job', listId: list.id, title: 'Inspection', notes: 'Synthetic',
  priority: 'normal', scope: 'work', repeat: 'weekly', due: '2028-02-29',
  schedule: { date: '2028-03-01', start: 1410, duration: 60 },
}
const fk = { code: 'ER_NO_REFERENCED_ROW_2' }
const check = { errno: 4025 }

async function verifyGuards() {
  // Invalid targets never receive a lock, inventory query or DDL.
  for (const enabled of [undefined, false, 'true', 1])
    assert.equal(await migrateR2(null, { enabled }), 'disabled')
  for (const change of [{ dbName: 'other' }, { port: 3306 }, { port: 3307 }, { inTxn: 1 },
    { checkKeys: 0 }, { checkValues: 0 }, { autoCommit: 0 }, {}]) {
    const target = { dbName: 'synthetic', port: 51000, dataDir: realpathSync(tmpdir()),
      autoCommit: 1, checkKeys: 1, checkValues: 1, ...change }
    const db = { query: sql => {
      assert.match(sql, /SELECT DATABASE\(\) AS dbName/)
      return [[target]]
    } }
    await assert.rejects(migrateR2(db, enabled), /disposable staging/)
  }
  console.log('PASS strict opt-in, wrong database, ports, directory, transaction and checks refused')
}

async function verifyUpgrade(db) {
  const snapshot = () => inventory(db, true)
  const baseline = await snapshot()
  assert.equal(await migrateR2(db), 'disabled')
  assert.deepEqual(await snapshot(), baseline)
  await db.beginTransaction()
  try {
    await assert.rejects(migrateR2(db, enabled), /clean disposable/)
  } finally {
    await db.rollback()
  }
  // Both empty collision fixtures are created and removed only in this test database.
  for (const comment of ['other.owner', 'itech.tasks-calendar.v2']) {
    await db.query('CREATE TABLE tc_hold (id INT) COMMENT=?', [comment])
    const collision = await snapshot()
    await assert.rejects(migrateR2(db, enabled), /collision/)
    assert.deepEqual(await snapshot(), collision)
    await db.query('DROP TABLE tc_hold')
  }
  const original = baseline.tc_schema[1][0].signature
  await db.execute('UPDATE tc_schema SET signature=? WHERE version=1', ['0'.repeat(64)])
  await assert.rejects(migrateR2(db, enabled), /mismatch/)
  await db.execute('UPDATE tc_schema SET signature=? WHERE version=1', [original])
  assert.deepEqual(await snapshot(), baseline)
  assert.equal(await migrateR2(db, enabled), 'created')
  const after = await snapshot()
  assert.deepEqual(Object.keys(after).filter(k => !(k in baseline)), ['tc_hold', 'tc_reminder'])
  assert.equal(after.tc_hold[1].length + after.tc_reminder[1].length, 0)
  const [marker] = after.tc_schema[1].slice(1)
  assert.equal(marker.version, 2)
  assert.match(marker.signature, /^[a-f0-9]{64}$/)
  const prior = await snapshot()
  delete prior.tc_reminder
  delete prior.tc_hold
  prior.tc_schema[1].pop()
  assert.deepEqual(prior, baseline)
  for (const migrateAgain of [migrateR2, migrate]) {
    assert.equal(await migrateAgain(db, enabled), 'unchanged')
    assert.deepEqual(await snapshot(), after)
  }
  console.log('PASS collision, partial install, R1 signature checks, exactly two empty tables and marker 2')
}

async function verifyStorage(admin, featurePool, owner, other, elsewhere) {
  const scope = user => {
    const { workspace, member } = r2Identity(user.session)
    return [workspace, member]
  }
  const reminder = (user, minute, date = '2028-02-29') => featurePool.execute(
    'INSERT INTO tc_reminder (workspace,member_ref,task_id,reminder_date,minute) VALUES(?,?,?,?,?)',
    [...scope(user), task.id, date, minute])
  const hold = (user, start, duration, title = 'Reservation') => featurePool.execute(
    'INSERT INTO tc_hold (workspace,member_ref,id,title,calendar_date,start_minute,duration_minute) VALUES(?,?,?,?,?,?,?)',
    [...scope(user), 'block', title, '2028-02-29', start, duration])
  await assert.rejects(reminder(other, 100), fk)
  await assert.rejects(reminder(elsewhere, 100), fk)
  await assert.rejects(hold(elsewhere, 60, 30), fk)
  await assert.rejects(reminder(owner, 1440), check)
  await assert.rejects(reminder(owner, 0, '9999-12-29'), check)
  for (const values of [[1440, 10], [60, 0], [60, 1441], [60, 20, ' ']])
    await assert.rejects(hold(owner, ...values), check)
  await reminder(owner, 1439)
  await assert.rejects(reminder(owner, 0), { code: 'ER_DUP_ENTRY' })
  await hold(owner, 1410, 90)
  await hold(other, 0, 1440) // This member has a list but no tasks.
  await assert.rejects(hold(owner, 60, 30), { code: 'ER_DUP_ENTRY' })

  const contents = await inventory(admin, true)
  const db = await featurePool.getConnection()
  try {
    await db.beginTransaction()
    const [removed] = await db.execute(
      'DELETE FROM tc_reminder WHERE workspace=? AND member_ref=? AND task_id=?', [...scope(owner), task.id])
    assert.equal(removed.affectedRows, 1)
    const [changed] = await db.execute(
      'UPDATE tc_hold SET duration_minute=30 WHERE workspace=? AND member_ref=? AND id=?', [...scope(owner), 'block'])
    assert.equal(changed.affectedRows, 1)
  } finally {
    await db.rollback()
    db.release()
  }
  assert.deepEqual(await inventory(admin, true), contents)
  console.log('PASS scoped foreign keys, date/time bounds, independent holds, grants and transactional rollback')
}

await verifyGuards()
await stageR2(async ({ admin, hostPool, featurePool, start, signIn }) => {
  const legacy = await start({ r2: 'false' })
  const before = await client(legacy)
  await before.save(0, list)
  await before.save(1, task)
  const baseline = await before.save(2, { type: 'set-star', id: task.id, star: true })
  // R1 stars are session-specific. Compare fresh sessions with fresh sessions,
  // and separately verify the original actor plus every stored star row.
  const newSession = await (await client(legacy)).read()
  assert.deepEqual(newSession, { ...baseline, stars: [] })
  const host = await inventory(admin)
  await verifyUpgrade(admin)
  await prepareR2Storage(admin, hostPool, featurePool)
  assert.deepEqual(await before.read(), baseline)
  const origin = await start()
  const owner = signIn(0, 0), other = signIn(1, 0), elsewhere = signIn(0, 1)
  const active = await client(origin, owner.cookie)
  assert.equal(active.policy.r2, true)
  await active.save(0, list)
  await active.save(1, task)
  await (await client(origin, other.cookie)).save(0, list)
  await verifyStorage(admin, featurePool, owner, other, elsewhere)
  const populated = await inventory(admin, true)
  assert.equal(await migrateR2(admin, enabled), 'unchanged')
  const off = await start({ r2: 'false' })
  const restored = await client(off)
  assert.equal(restored.policy.r2, undefined)
  assert.deepEqual(await restored.read(), newSession)
  assert.deepEqual(await before.read(), baseline)
  await request(off, 'state', { cookie: owner.cookie, policy: active.policy, status: 403 })
  assert.equal(await migrateR2(admin), 'disabled')
  assert.equal(await migrate(admin, enabled), 'unchanged')
  const reopened = await client(await start(), owner.cookie)
  assert.deepEqual(await reopened.read(), await active.read())
  assert.deepEqual(await inventory(admin, true), populated)
  assert.deepEqual(await inventory(admin), host)
  console.log('PASS populated rerun and off/on/off/on without data loss;', Object.keys(host).length - 4,
    'host tables, triggers, routines and events unchanged')

  // Simulate an interrupted install and schema drift. Discard the fixture, never repair in place.
  const marker = populated.tc_schema[1][1]
  await admin.query('DELETE FROM tc_schema WHERE version=2')
  await assert.rejects(migrateR2(admin, enabled), /Incomplete schema history/)
  await admin.execute('INSERT INTO tc_schema VALUES(2,?)', [marker.signature])
  await admin.query('ALTER TABLE tc_hold ADD COLUMN unexpected INT')
  const altered = await inventory(admin, true)
  await assert.rejects(migrateR2(admin, enabled), /mismatch/)
  assert.deepEqual(await inventory(admin, true), altered)
  assert.deepEqual(await inventory(admin), host)
  console.log('PASS unmarked tables and schema drift rejected without repair or data changes')
})
