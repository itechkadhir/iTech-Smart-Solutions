import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { grantTeamTables, stage } from './stage.mjs'

const first = '1000-01-01'
const last = '9999-12-28'

await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const auth = {
    active: true, permissions: ['tc:read', 'tc:write'], zone: 'Asia/Kolkata',
    workspace: randomUUID(), member: randomUUID(), binding: randomUUID(), csrf: randomUUID(),
  }
  const { origin } = await serve(base => host.after(hostPool, {
    origin: base, pool: featurePool, enabled: () => true, resolveAccess: () => auth,
  }))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const stateUrl = origin + '/api/tc/state'
    const headers = { Origin: origin, 'X-TC-Binding': auth.binding, 'X-CSRF-Token': auth.csrf }
    let writes = 0
    page.on('request', request => {
      if (request.method() === 'POST' && request.url() === stateUrl) writes++
    })
    async function read() {
      const response = await page.request.get(stateUrl, { headers })
      assert.equal(response.status(), 200)
      return response.json()
    }

    const tc = page.locator('[data-tc]')
    const dialog = tc.locator('dialog[open]')
    const button = name => tc.getByRole('button', { name, exact: true })
    const submit = dialog.locator('button[type=submit]')
    const title = dialog.getByLabel('Title', { exact: true })
    const due = dialog.getByLabel('Due date')
    const day = dialog.getByLabel('Calendar date')
    const start = dialog.getByLabel('Start time')
    const duration = dialog.getByLabel('Duration in minutes')
    async function save() {
      const prior = writes
      await submit.click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal(writes, prior + 1)
      return (await read()).tasks
    }
    async function blocked(field, reason) {
      const prior = writes
      const draft = await title.inputValue()
      await submit.click()
      assert.ok(await dialog.isVisible())
      assert.equal(await title.inputValue(), draft)
      assert.ok(await field.evaluate((input, key) => input.validity[key] && input.validationMessage, reason), reason)
      assert.equal(writes, prior)
    }
    await page.goto(origin + '/#tasks')
    await tc.getByText('+ New list', { exact: true }).click()
    await dialog.getByLabel('List name').fill('Visits')
    await save()
    await button('New Task').click()
    await title.fill('Unscheduled')
    await start.fill('09:30')
    await blocked(day, 'customError')
    await start.fill('')
    const [parent] = await save()
    assert.equal(parent.schedule, null)
    assert.equal(parent.due, null)

    await tc.getByLabel('Actions for Unscheduled').selectOption('sub')
    await title.fill('Deadline only')
    await due.fill('2028-02-29')
    await start.fill('00:00')
    await blocked(day, 'customError')
    await start.fill('')
    const child = (await save()).find(task => task.parentId === parent.id)
    assert.equal(child.due, '2028-02-29')
    assert.equal(child.schedule, null)
    console.log('PASS start time requires a calendar date on new tasks and subtasks, including due-only drafts')

    await tc.getByLabel('Actions for Unscheduled').selectOption('edit')
    await title.fill('Earliest')
    await start.fill('00:00')
    await blocked(day, 'customError')
    await day.fill('0999-12-31')
    await blocked(day, 'rangeUnderflow')
    await day.fill(first)
    await due.fill('9999-12-29')
    await blocked(due, 'rangeOverflow')
    await due.fill('')
    await duration.fill('')
    await blocked(duration, 'valueMissing')
    await start.fill('')
    const allDay = (await save()).find(task => task.id === parent.id)
    assert.deepEqual(allDay.schedule, { date: first, start: null, duration: null })

    await page.locator('#sidebar a[href="#calendar"]').click()
    const picker = tc.locator('.calendar-controls').getByLabel('Calendar date')
    const current = tc.locator('.task-title time')
    const displayed = () => current.getAttribute('datetime')
    if (!await picker.isVisible()) await tc.locator('.month').click()
    await picker.fill(first)
    await button('Edit schedule for Earliest').click()
    await start.fill('00:00')
    await day.fill('')
    await blocked(day, 'customError')
    await day.fill(first)
    const earliest = (await save()).find(task => task.id === parent.id)
    assert.deepEqual(earliest.schedule, { date: first, start: 0, duration: 30 })
    await picker.fill(last)
    await button('New Task').click()
    await title.fill('Latest')
    assert.equal(await day.inputValue(), last)
    await day.fill('')
    await start.fill('23:30')
    await blocked(day, 'customError')
    await day.fill(last)
    await duration.fill('60')
    const latest = (await save()).find(task => task.title === 'Latest')
    assert.deepEqual(latest.schedule, { date: last, start: 1410, duration: 60 })
    console.log('PASS task and Calendar edits, all-day and timed schedules, required duration and date limits')

    const before = await read()
    const prior = writes
    for (const invalid of ['0999-12-31', '9999-12-31', '10000-01-01', '']) {
      await picker.fill(invalid)
      await picker.blur()
      assert.equal(await displayed(), last)
      assert.equal(await picker.inputValue(), last)
    }
    await button('3-day').click()
    await picker.fill('9999-12-27')
    await button('Next').click()
    assert.equal(await displayed(), last)
    assert.ok(await button('Next').isDisabled())
    await tc.locator('.schedule-grid [data-continued]').waitFor()
    await tc.getByLabel('List view').click()
    await tc.locator('.agenda [data-continued]').waitFor()
    const latestGrip = tc.getByRole('button', { name: 'Reschedule Latest' })
    await latestGrip.press('ArrowRight')
    await latestGrip.press('ArrowDown')
    assert.equal(writes, prior)
    await picker.fill('1000-01-02')
    await button('Previous').click()
    assert.equal(await displayed(), first)
    assert.ok(await button('Previous').isDisabled())
    await button('Day').click()
    await tc.getByLabel('Grid view').click()
    assert.ok(await button('Previous').isDisabled())
    const earliestGrip = tc.getByRole('button', { name: 'Reschedule Earliest' })
    await earliestGrip.press('ArrowLeft')
    await earliestGrip.press('ArrowUp')
    await button('Next').click()
    assert.equal(await displayed(), '1000-01-02')
    assert.ok(await button('Previous').isEnabled())
    await picker.fill(last)
    assert.ok(await button('Next').isDisabled())
    await button('Previous').click()
    assert.equal(await displayed(), '9999-12-27')
    assert.ok(await button('Next').isEnabled())
    assert.deepEqual(await read(), before)
    assert.equal(writes, prior)
    assert.deepEqual(errors, [])
    console.log('PASS invalid picker dates, Day and 3-day navigation, agenda, overnight display and keyboard limits without writes')

    await page.locator('#sidebar a[href="#tasks"]').click()
    await tc.getByRole('tab', { name: 'Visits' }).click()
    await tc.getByLabel('Actions for Latest').selectOption('edit')
    await dialog.getByLabel('Repeat').selectOption('weekly')
    await save()
    const repeating = await read()
    const complete = tc.getByRole('checkbox', { name: 'Latest', exact: true })
    await complete.click()
    await tc.getByRole('status').filter({ hasText: 'Not completed.' }).waitFor()
    assert.equal(await complete.isChecked(), false)
    assert.deepEqual(await read(), repeating)
    console.log('PASS out-of-range recurrence leaves the existing task and revision intact')
  } finally {
    await browser.close()
  }
})
