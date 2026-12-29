import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { today } from '../../shared/tc/model.mjs'
import { grantTeamTables, stage } from './stage.mjs'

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
    async function read() {
      const response = await page.request.get(stateUrl, { headers })
      assert.equal(response.status(), 200)
      return response.json()
    }

    // Only intercept writes from the browser. Independent reads always see the real database.
    const replies = []
    const writes = []
    const isWrite = request => request.method() === 'POST' && request.url() === stateUrl
    await page.route(stateUrl, route => {
      if (!isWrite(route.request())) return route.continue()
      writes.push(route.request().postDataJSON())
      const respond = replies.shift()
      return respond ? respond(route) : route.continue()
    })
    const tc = page.locator('[data-tc]')
    const status = tc.locator('.board-content [role=status]')
    const dialog = tc.locator('dialog[open]')
    const submit = dialog.locator('button[type=submit]')
    const title = dialog.getByLabel('Title', { exact: true })
    const notes = dialog.getByLabel('Notes', { exact: true })
    const create = tc.getByRole('button', { name: 'New Task', exact: true })
    const saved = () => status.filter({ hasText: /^Saved\.$/ }).waitFor()
    async function save() {
      await submit.click()
      await dialog.waitFor({ state: 'detached' })
      await saved()
    }
    async function rejected(code) {
      const result = page.waitForResponse(r => isWrite(r.request()))
      await submit.click()
      assert.equal((await result).status(), code)
      await dialog.locator('form .status').filter({ hasText: /\S/ }).waitFor()
      await dialog.locator('button[type=submit]:enabled').waitFor()
      assert.doesNotMatch(await status.textContent(), /^Saved\.$/)
    }

    await page.goto(origin + '/#tasks')
    await tc.getByText('+ New list', { exact: true }).click()
    await dialog.getByLabel('List name').fill('Workshop')
    await save()
    await create.click()
    await title.fill('Two quick actions')
    await save()
    const initial = await read()
    const row = tc.locator('[data-task]')
    const star = Promise.withResolvers()
    const complete = Promise.withResolvers()
    replies.push(async route => { await star.promise; await route.continue() })
    replies.push(async route => { await complete.promise; await route.continue() })
    const before = writes.length
    try {
      await Promise.all([page.waitForRequest(isWrite), row.locator('.star').click()])
      await row.getByRole('checkbox').click()
      assert.equal(writes.length, before + 1)
      assert.match(await status.textContent(), /saving/i)
      const second = page.waitForRequest(isWrite)
      star.resolve()
      await second
      assert.match(await status.textContent(), /saving/i)
      const interim = await read()
      assert.deepEqual(interim.stars, [initial.tasks[0].id])
      assert.equal(interim.tasks[0].completedAt, null)
      await page.locator('#sidebar a[href="#calendar"]').click()
      assert.equal(new URL(page.url()).hash, '#tasks')
    } finally {
      star.resolve()
      complete.resolve()
    }
    await page.waitForURL('**/#calendar')
    await tc.getByRole('heading', { name: 'Calendar' }).waitFor()
    await page.locator('#sidebar a[href="#tasks"]').click()
    await tc.getByRole('tab', { name: 'Workshop' }).waitFor()
    assert.deepEqual(writes.slice(before).map(w => [w.action.type, w.expectedRevision]), [
      ['set-star', initial.revision], ['set-complete', initial.revision + 1],
    ])
    await page.reload()
    await tc.getByRole('tab', { name: 'Workshop' }).click()
    await tc.locator('summary').click()
    await row.locator('.star[aria-pressed=true]').waitFor()
    assert.ok(await row.getByRole('checkbox').isChecked())
    console.log('PASS star and completion in order, no early Saved, deferred navigation and both changes after reload')

    const prior = await read()
    // A rejected checkbox change must be reset even if the row was cached.
    replies.push(route => route.fulfill({ status: 422 }))
    await row.getByRole('checkbox').uncheck()
    await status.filter({ hasText: 'Operation unavailable.' }).waitFor()
    assert.ok(await row.getByRole('checkbox').isChecked())
    assert.deepEqual(await read(), prior)
    await create.click()
    await title.fill('Visit workshop')
    await notes.fill('Take tools and cable')
    const date = today(auth.zone)
    await dialog.getByLabel('Calendar date').fill(date)
    await dialog.getByLabel('Start time').fill('09:30')
    await dialog.getByLabel('Duration in minutes').fill('45')
    replies.push(route => route.fulfill({ status: 503 }))
    await rejected(503)
    assert.deepEqual(await read(), prior)
    assert.equal(await title.inputValue(), 'Visit workshop')
    assert.equal(await notes.inputValue(), 'Take tools and cable')
    await save()
    const visit = (await read()).tasks.find(t => t.title === 'Visit workshop')
    assert.deepEqual(visit.schedule, { date, start: 570, duration: 45 })
    await page.locator('#sidebar a[href="#calendar"]').click()
    const event = tc.getByRole('button', { name: 'Edit schedule for Visit workshop' })
    const move = tc.getByRole('button', { name: 'Reschedule Visit workshop' })
    const paused = Promise.withResolvers()
    replies.push(async route => { await paused.promise; await route.continue() })
    try {
      await Promise.all([page.waitForRequest(isWrite), move.press('ArrowDown')])
      await move.press('ArrowDown')
      assert.match(await status.textContent(), /saving/i)
    } finally {
      paused.resolve()
    }
    await saved()
    const shifted = (await read()).tasks.find(t => t.id === visit.id)
    assert.equal(shifted.schedule.start, 630)
    console.log('PASS failed checkbox restoration and rapid Calendar moves')
    await event.click()
    await notes.fill('Keep this scheduling change')
    await dialog.getByLabel('Start time').fill('11:30')
    replies.push(route => route.fulfill({ status: 503 }))
    await rejected(503)
    assert.equal(await notes.inputValue(), 'Keep this scheduling change')
    assert.equal(await dialog.getByLabel('Start time').inputValue(), '11:30')
    assert.deepEqual((await read()).tasks.find(t => t.id === visit.id), shifted)
    await save()
    const edited = await read()
    const updated = edited.tasks.find(t => t.id === visit.id)
    assert.equal(updated.notes, 'Keep this scheduling change')
    assert.deepEqual(updated.schedule, { date, start: 690, duration: 45 })
    console.log('PASS task creation and Calendar edits preserve drafts and retry on failure')

    // A concurrent edit must keep its revision. Never replay a stale form over a newer save.
    await event.click()
    await notes.fill('My draft')
    const action = { ...writes.at(-1).action, notes: 'Another session' }
    const concurrent = await page.request.post(stateUrl, {
      headers, data: { action, expectedRevision: edited.revision },
    })
    assert.equal(concurrent.status(), 200)
    await rejected(409)
    assert.equal(await notes.inputValue(), 'My draft')
    const afterConflict = writes.length
    await submit.click()
    await dialog.locator('.status').filter({ hasText: /changed elsewhere/i }).waitFor()
    assert.equal(writes.length, afterConflict)
    assert.deepEqual(await read(), await concurrent.json())
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    console.log('PASS revision conflict retains the draft and protects the other session')

    // Let the real transaction commit, then lose the response in transit.
    await page.locator('#sidebar a[href="#tasks"]').click()
    await create.click()
    await title.fill('Exactly one addition')
    let committed
    replies.push(async route => {
      committed = (await route.fetch()).status()
      await route.abort('connectionreset')
    })
    await save()
    assert.equal(committed, 200)
    const confirmed = await read()
    assert.equal(confirmed.tasks.filter(t => t.title === 'Exactly one addition').length, 1)
    assert.equal(confirmed.revision, edited.revision + 2)
    console.log('PASS lost acknowledgement after commit recovers without duplicate creation')

    await create.click()
    await title.fill('Keep across outage')
    await notes.fill('Still typing')
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const availability = origin + '/api/tc/availability'
    await page.route(availability, route => route.fulfill({ status: 503 }), { times: 1 })
    const recovered = page.waitForResponse(r => r.url() === availability && r.ok(), { timeout: 22000 })
    await focus()
    await dialog.locator('.status').filter({ hasText: /Reconnecting/ }).waitFor()
    assert.ok(await submit.isDisabled())
    assert.equal(await title.inputValue(), 'Keep across outage')
    assert.equal(await notes.inputValue(), 'Still typing')
    assert.equal(new URL(page.url()).hash, '#tasks')
    await notes.fill('Added while offline')
    await recovered
    await save()
    const restored = await read()
    assert.equal(restored.revision, confirmed.revision + 1)
    assert.equal(restored.tasks.filter(t => t.title === 'Exactly one addition').length, 1)
    assert.equal(restored.tasks.find(t => t.title === 'Keep across outage').notes, 'Added while offline')
    await create.click()
    await title.fill('Revoke this session')
    auth.active = false
    const denied = page.waitForResponse(r => r.url() === availability && r.status() === 403)
    await focus()
    await denied
    await tc.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    console.log('PASS automatic reconnection retains draft while an actual denial closes the board')
  } finally {
    await browser.close()
  }
})
