import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { shiftDate, today } from '../../shared/tc/model.mjs'
import { grantTeamTables, stage } from './stage.mjs'

// Both browser origins use the same disposable team board. The second one
// exercises Worker routing entirely on loopback, without a tunnel.
await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const auth = {
    active: true, permissions: ['tc:read', 'tc:write'],
    workspace: randomUUID(), member: randomUUID(), binding: randomUUID(), csrf: randomUUID(),
    // Keep the test away from a real midnight rollover.
    zone: new Date().getUTCHours() === 23 ? 'Asia/Kolkata' : 'UTC',
  }
  const factory = origin => host.after(hostPool, {
    origin, pool: featurePool, enabled: () => true, resolveAccess: () => auth,
  })
  const direct = await serve(factory, { worker: false })
  const proxy = await serve(factory, { worker: true })
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const errors = []
    async function open(origin, route) {
      const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } })
      page.setDefaultTimeout(15000)
      page.on('pageerror', error => errors.push(error.message))
      await page.context().route('**/*', req =>
        new URL(req.request().url()).origin === origin ? req.continue() : req.abort())
      await page.goto(origin + '/#' + route)
      return page
    }
    const date = today(auth.zone)
    const local = await open(direct.origin, 'tasks')
    const tc = local.locator('[data-tc]')
    const dialog = tc.locator('dialog[open]')
    await tc.getByRole('button', { name: 'New Task' }).press('Enter')
    await dialog.getByLabel('List name').fill('Field work')
    await dialog.getByLabel('List name').press('Enter')
    await dialog.getByLabel('Title', { exact: true }).fill('Inspection')
    await dialog.getByLabel('Calendar date').fill(date)
    await dialog.getByLabel('Start time').fill('09:30')
    await dialog.getByLabel('Duration in minutes').fill('45')
    await dialog.locator('[type=submit]').press('Enter')
    await dialog.waitFor({ state: 'detached' })
    const row = tc.locator('[data-task]')
    const id = await row.getAttribute('data-task')
    assert.ok(id)

    const remote = await open(proxy.origin, 'dashboard')
    const link = remote.locator('.dash-task')
    await link.filter({ hasText: 'Inspection' }).waitFor()
    assert.equal(await link.getAttribute('href'), '#tasks/' + id)
    await link.press('Enter')
    const board = remote.locator('[data-tc]')
    assert.equal(await board.locator('.highlight').getAttribute('data-task'), id)
    await remote.goto(proxy.origin + '/#calendar')
    const grip = board.getByRole('button', { name: /^Reschedule Inspection/ })
    async function move(key, expected) {
      const [response] = await Promise.all([
        remote.waitForResponse(r => r.url().endsWith('/api/tc/state') && r.request().method() === 'POST'),
        grip.press(key),
      ])
      assert.equal(response.status(), 200)
      const { tasks } = await response.json()
      assert.equal(tasks.length, 1)
      assert.equal(tasks[0].id, id)
      assert.deepEqual(tasks[0].schedule, { date: expected, start: 570, duration: 45 })
      await board.locator('.board-content [role=status]').filter({ hasText: /^Saved\.$/ }).waitFor()
    }
    await move('ArrowRight', shiftDate(date, 1))
    await local.goto(direct.origin + '/#dashboard')
    await local.getByText('No open tasks scheduled for today.', { exact: true }).waitFor()
    await move('ArrowLeft', date)
    await local.reload()
    await local.locator('.dash-task').press('Enter')
    assert.equal(await row.getAttribute('data-task'), id)
    await row.getByRole('checkbox').press('Space')
    await tc.locator('summary').waitFor()
    await remote.goto(proxy.origin + '/#dashboard')
    await remote.getByText('No open tasks scheduled for today.', { exact: true }).waitFor()
    await remote.goto(proxy.origin + '/#tasks')
    await board.getByRole('tab', { name: 'Field work' }).click()
    await board.locator('summary').press('Enter')
    const completed = board.locator('[data-task]')
    await completed.waitFor()
    assert.equal(await completed.getAttribute('data-task'), id)
    assert.ok(await completed.getByRole('checkbox').isChecked())
    assert.equal((await admin.query('SELECT COUNT(*) n FROM tc_tasks'))[0][0].n, 1)
    assert.deepEqual(errors, [])
    console.log('PASS one task across direct and Worker sessions, Dashboard links, Calendar moves, completion and reload')
  } finally {
    await browser.close()
  }
})
