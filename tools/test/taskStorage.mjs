import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { board } from '../../backend/tc/store.mjs'
import { today } from '../../shared/tc/model.mjs'
import { grantTeamTables, stage } from './stage.mjs'

const list = { type: 'new-list', id: 'visits', name: 'Visits' }
const task = {
  type: 'add-task', id: 'job', listId: list.id, title: 'Inspection', notes: 'Synthetic',
  priority: 'normal', scope: 'work', repeat: 'none', due: null, schedule: null,
}
const remove = { type: 'remove-list', id: list.id }
const allowed = async () => {}
const auth = {
  active: true, permissions: ['tc:read', 'tc:write'], zone: 'Asia/Kolkata',
  workspace: randomUUID(), member: randomUUID(), binding: randomUUID(), csrf: randomUUID(),
}

await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve(base => host.after(hostPool, {
    origin: base, pool: featurePool, enabled: () => true, resolveAccess: () => auth,
  }))
  const owner = [auth.workspace, auth.member]
  const current = () => board(featurePool, auth, null, allowed)
  const write = (expectedRevision, action, recheck = allowed) =>
    board(featurePool, auth, { expectedRevision, action }, recheck)
  const stored = async () => (await admin.execute(
    'SELECT * FROM tc_tasks WHERE workspace=? AND member_ref=? AND list_id=? ORDER BY id',
    [...owner, list.id],
  ))[0]
  await write(0, list)
  await write(1, task)
  await write(2, { ...task, parentId: task.id, id: 'child', title: 'Child',
    schedule: { date: today(auth.zone), start: 480, duration: 45 } })
  await write(3, { type: 'set-star', id: 'child', star: true })
  await assert.rejects(write(4, remove), { tcStatus: 400 })
  await write(4, { type: 'set-complete', id: task.id, done: true })
  await assert.rejects(write(5, remove), { tcStatus: 400 })
  await write(5, { type: 'remove-task', id: task.id })
  const history = await stored()
  assert.equal(history.length, 2)
  await assert.rejects(write(5, remove), { tcStatus: 409 })
  await assert.rejects(write(6, remove, async () => { throw Error('Lost access') }), /Lost access/)
  assert.deepEqual((await current()).lists, [{ id: list.id, name: list.name }])
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const tc = page.locator('[data-tc]')
    const dialog = tc.locator('dialog[open]')
    const visits = tc.getByRole('tab', { name: list.name, exact: true })
    const actions = tc.getByLabel('List actions', { exact: true })
    async function save() {
      await dialog.locator('button[type=submit]').click()
      await dialog.waitFor({ state: 'detached' })
    }
    await page.goto(origin + '/#tasks')
    await visits.click()
    await actions.selectOption('remove')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await visits.waitFor()
    assert.equal((await current()).revision, 6)
    await actions.selectOption('remove')
    await save()
    await page.reload()
    await tc.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()
    assert.equal(await visits.count(), 0)
    assert.deepEqual(await current(), { revision: 7, lists: [], tasks: [], stars: [] })
    await assert.rejects(write(7, list), { tcStatus: 400 })
    await assert.rejects(write(7, { ...list, type: 'rename-list' }), { tcStatus: 404 })
    await assert.rejects(write(7, task), { tcStatus: 404 })
    const headers = { 'X-TC-Binding': auth.binding }
    for (const path of ['search?q=Child', 'today']) {
      const response = await page.request.get(origin + '/api/tc/' + path, { headers })
      assert.equal(response.status(), 200)
      assert.deepEqual(await response.json(), [])
    }
    await tc.getByRole('button', { name: 'New Task', exact: true }).click()
    await dialog.getByLabel('List name').fill(list.name)
    await dialog.locator('button[type=submit]').click()
    await dialog.getByLabel('Title', { exact: true }).fill('Replacement')
    await save()
    await visits.click()
    assert.equal(await actions.locator('option[value=remove]').count(), 0)
    const latest = await current()
    assert.equal(latest.tasks.length, 1)
    assert.notEqual(latest.lists[0].id, list.id)
    for (const id of ['job', 'child']) {
      await assert.rejects(write(latest.revision, { ...task, id, listId: latest.lists[0].id }), { tcStatus: 400 })
    }
    assert.deepEqual(await current(), latest)
    assert.deepEqual(await stored(), history)
    const [[archived]] = await admin.execute('SELECT name,position FROM tc_lists WHERE workspace=? AND member_ref=? AND id=?',
      [...owner, list.id])
    assert.deepEqual(archived, { name: list.name, position: 2 ** 31 })
    assert.equal((await admin.query('SELECT COUNT(*) n FROM tc_stars'))[0][0].n, 1)
    assert.deepEqual(errors, [])
    console.log('PASS cancel, rollback, archive, reload, name reuse, ID protection, retained tasks, hidden subtask and star')
  } finally {
    await browser.close()
  }

  // A second board uses the same list ID and legacy records with explicit JSON nulls.
  const other = { ...auth, member: randomUUID() }
  const send = (expectedRevision, action) => board(featurePool, other, { expectedRevision, action }, allowed)
  await send(0, list)
  const seed = { title: 'Task', notes: '', priority: 'normal', scope: 'work', repeat: 'none',
    schedule: null, due: null, parentId: null, completedAt: null, deletedAt: null }
  for (let start = 0; start < 2000; start += 100) {
    const rows = Array.from({ length: 100 }, (_, offset) => {
      const i = start + offset
      const deletedAt = i % 4 === 3 ? null : '2026-12-01T00:00:00.000Z'
      return [other.workspace, other.member, 'row' + i, list.id, i, JSON.stringify({ ...seed, deletedAt })]
    })
    await admin.query('INSERT INTO tc_tasks VALUES ?', [rows])
  }
  const extra = await send(1, task)
  assert.equal(extra.tasks.length, 501)
  const moved = await send(2, { type: 'move-task', id: task.id, listId: list.id, target: 'row3', before: true })
  assert.equal(moved.tasks[0].id, task.id)
  assert.deepEqual(await board(featurePool, other, null, allowed), moved)
  await assert.rejects(send(3, { ...task, id: 'row0' }), { tcStatus: 400 })
  const [[counts]] = await admin.execute(
    "SELECT COUNT(*) n, COUNT(JSON_VALUE(details,'$.deletedAt')) retained FROM tc_tasks WHERE workspace=? AND member_ref=?",
    [other.workspace, other.member],
  )
  assert.deepEqual(counts, { n: 2001, retained: 1500 })
  assert.deepEqual(await stored(), history)
  console.log('PASS 500 current + 1,500 deleted accepts task 501 and retains manual order and board isolation')

  // Two sessions compete for the last slot. Only one can commit at revision 3.
  for (let start = 2001; start < 3499; start += 100) {
    const rows = Array.from({ length: Math.min(100, 3499 - start) }, (_, offset) => {
      const i = start + offset
      return [other.workspace, other.member, 'row' + i, list.id, i, JSON.stringify(seed)]
    })
    await admin.query('INSERT INTO tc_tasks VALUES ?', [rows])
  }
  const lastSlot = await Promise.allSettled(['first', 'second'].map(id => send(3, { ...task, id })))
  assert.equal(lastSlot.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(lastSlot.find(result => result.status === 'rejected').reason.tcStatus, 409)
  await assert.rejects(send(4, { ...task, id: 'overflow' }), { tcStatus: 422 })
  const full = await board(featurePool, other, null, allowed)
  assert.equal(full.revision, 4)
  assert.equal(full.tasks.length, 2000)
  await send(4, { type: 'remove-task', id: task.id })
  const refilled = await send(5, { ...task, id: 'replacement' })
  assert.equal(refilled.tasks.length, 2000)
  assert.deepEqual(await board(featurePool, other, null, allowed), refilled)
  console.log('PASS last-slot race, capacity rejection, freed slot and reload with 3,501 stored tasks')
})
