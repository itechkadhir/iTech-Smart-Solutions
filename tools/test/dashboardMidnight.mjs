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
    const page = await browser.newPage({
      serviceWorkers: 'block', timezoneId: 'UTC', viewport: { width: 1440, height: 960 },
    })
    page.setDefaultTimeout(10000)
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const errors = []
    const reads = { tickets: 0, schedule: 0 }
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname === '/api/tickets' && url.searchParams.get('view') === 'dashboard') reads.tickets++
      if (url.pathname === '/api/tc/today') reads.schedule++
    })
    async function checkReads(tickets, schedule) {
      // Let React commit effects and any competing visibility/focus fetches finish.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await page.waitForLoadState('networkidle')
      assert.deepEqual(errors, [])
      assert.deepEqual(reads, { tickets, schedule })
    }

    // Only the browser clock jumps. Change the disposable server's real today
    // task between jumps so stale data cannot pass by rerendering the heading.
    let revision = 0
    async function write(action) {
      const response = await page.request.post(origin + '/api/tc/state', {
        headers: { Origin: origin, 'X-TC-Binding': auth.binding, 'X-CSRF-Token': auth.csrf },
        data: { expectedRevision: revision++, action },
      })
      assert.equal(response.status(), 200)
    }
    const schedule = title => write({
      type: revision === 1 ? 'add-task' : 'edit-task', id: 'visit', listId: 'team', title,
      priority: 'normal', scope: 'work', repeat: 'none', notes: '', due: null,
      schedule: { date: today(auth.zone), start: 570, duration: 45 },
    })
    const ticket = id => admin.execute(`INSERT INTO tickets
      (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status)
      VALUES (?,'','Demo','','','','','IT','Normal','Project','','','','Test','2026-03-31 12:00:00','Pending')`, [id])
    const heading = text => page.locator('.dash-title p').filter({ hasText: text }).waitFor()
    const task = text => page.locator('.dash-task').filter({ hasText: text }).waitFor()
    const metric = label => page.locator('.metric').filter({ hasText: label }).locator('strong').innerText()
    const period = page.locator('select.fiscal-year')
    const focus = () => page.evaluate(() => {
      window.dispatchEvent(new Event('pageshow'))
      window.dispatchEvent(new Event('focus'))
    })

    await write({ type: 'new-list', id: 'team', name: 'Team' })
    await schedule('March visit')
    await ticket('demo-1')
    await page.clock.install({ time: new Date('2026-03-31T18:28:00Z') })
    await page.goto(origin + '/#dashboard')
    await task('March visit')
    await heading('31 March 2026')
    await checkReads(1, 1)
    assert.equal(await period.inputValue(), '2025')
    assert.equal(await metric('Last month'), '0')
    assert.equal(await metric('Last quarter'), '0')

    // Calendar midnight in India, still March in the browser's ticket timezone.
    await schedule('April visit')
    await page.clock.fastForward(130000)
    await task('April visit')
    await heading('1 April 2026')
    await checkReads(1, 2)
    assert.equal(await period.inputValue(), '2025')
    assert.equal(await metric('Last month'), '0')
    await ticket('demo-2')
    await page.clock.fastForward('05:30:00')
    await page.getByRole('button', { name: '#demo-2' }).waitFor()
    await checkReads(2, 2)
    assert.equal(await metric('Last month'), '2')
    assert.equal(await metric('Last quarter'), '2')
    assert.equal(await period.inputValue(), '2026')

    // A wall-clock change without timer callbacks must be caught on wake.
    await period.selectOption('2025')
    await schedule('Next year visit')
    await page.clock.setSystemTime(new Date('2027-04-01T00:00:05Z'))
    await focus()
    await task('Next year visit')
    await heading('1 April 2027')
    await checkReads(3, 3)
    assert.equal(await period.inputValue(), '2025')
    assert.equal(await metric('Last month'), '0')
    await focus()
    await checkReads(3, 3)

    await period.selectOption('custom')
    const dates = page.locator('.completion-dates input')
    await dates.first().fill('2026-03-01')
    await dates.last().fill('2026-03-31')
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await schedule('Return visit')
    await page.clock.fastForward(2 * 86400000)
    await checkReads(3, 3)
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })
    await task('Return visit')
    await heading('3 April 2027')
    await checkReads(4, 4)
    assert.equal(await period.inputValue(), 'custom')
    assert.equal(await dates.first().inputValue(), '2026-03-01')
    assert.equal(await dates.last().inputValue(), '2026-03-31')
    assert.equal(await page.locator('.completion dd').first().innerText(), '2')

    // A transient failure at browser midnight must not discard either custom date.
    await page.route('**/api/tickets?view=dashboard*', route =>
      route.fulfill({ status: 503, json: { error: 'Temporary failure' } }), { times: 1 })
    await page.clock.setSystemTime(new Date('2027-04-04T00:00:05Z'))
    await focus()
    await page.getByRole('alert').filter({ hasText: 'Temporary failure' }).getByRole('button', { name: 'Retry' }).click()
    await heading('4 April 2027')
    await task('Return visit')
    assert.equal(await period.inputValue(), 'custom')
    assert.equal(await dates.first().inputValue(), '2026-03-01')
    assert.equal(await dates.last().inputValue(), '2026-03-31')
    assert.equal(reads.tickets, 6)
    const afterRetry = reads.schedule

    await page.evaluate(() => { location.hash = 'tickets' })
    await page.locator('.dashboard-home').waitFor({ state: 'hidden' })
    await page.clock.fastForward(86400000)
    await focus()
    await checkReads(6, afterRetry)
    console.log('PASS dashboard midnight in separate zones, fiscal periods, resume, retry and deduplicated reads')
  } finally {
    await browser.close()
  }
})
