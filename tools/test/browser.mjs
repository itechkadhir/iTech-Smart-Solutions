import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const engines = [
  ['Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
  ['Edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
]
async function session(browser, origin, user, mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    timezoneId: 'Asia/Kolkata',
    serviceWorkers: 'block',
  })
  await context.addCookies([
    { url: origin, name: 'itech_tc', value: user.token, httpOnly: true, sameSite: 'Strict' },
  ])
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error('Page error', err.message)
  })
  return { page, errors, tc: page.locator('[data-tc]') }
}
async function changed(page, fn, status = 200) {
  const wait = page.waitForResponse(
    (r) => r.url().endsWith('/api/tc/state') && r.request().method() === 'POST',
  )
  await fn()
  assert.equal((await wait).status(), status)
}
async function hostPages(browser, origin, user) {
  const { page, errors } = await session(browser, origin, user)
  await page.goto(origin + '/#dashboard')
  const titles = []
  await page.getByRole('heading', { name: 'Ticket overview' }).waitFor()
  for (const [route, heading] of [
    ['dashboard', 'Overall completion'],
    ['customer-register', 'Customer Register'],
    ['tickets', 'Ticket History'],
  ]) {
    const nav = page.locator('#sidebar a[href="#' + route + '"]')
    await nav.click()
    await page.getByRole('heading', { name: heading, exact: true }).waitFor()
    if (route === 'tickets') await page.locator('.results .row-meta strong').waitFor()
    assert.equal(await nav.getAttribute('aria-current'), 'page')
    titles.push(await page.locator('main h1:visible,main h2:visible').allTextContents())
  }
  assert.deepEqual(errors, [])
  await page.context().close()
  return titles
}
async function formRoundTrip(page, tc, user) {
  await tc.getByText('+ New list', { exact: true }).click()
  await tc.getByLabel('List name').fill('Synthetic list')
  const save = (name) =>
    changed(page, () => tc.getByRole('button', { name, exact: true }).click())
  await save('Save')
  await tc.getByRole('button', { name: 'New Task', exact: true }).click()
  await tc.getByLabel('Title', { exact: true }).fill('Form check')
  await save('Create task')
  const actions = tc.getByLabel('Actions for Form check')
  await actions.selectOption('edit')
  await tc.getByLabel('Notes').fill('Synthetic note')
  await save('Save changes')
  await tc.getByText('Saved.', { exact: true }).waitFor()
  const state = await user.read()
  assert.equal(state.tasks.find((t) => t.title === 'Form check').notes, 'Synthetic note')
  const requests = []
  const track = request => {
    if (new URL(request.url()).pathname === '/api/tc/state') requests.push(request.method())
  }
  page.on('request', track)
  await actions.selectOption({ label: 'View Task' })
  const view = tc.getByRole('dialog', { name: 'View Task' })
  await view.getByText('Synthetic note').waitFor()
  await view.getByText('Synthetic list').waitFor()
  assert.equal(await view.locator('input, select, textarea').count(), 0)
  await view.getByRole('button', { name: 'Close' }).click()
  await view.waitFor({ state: 'detached' })
  page.off('request', track)
  assert.deepEqual(requests, [])
  assert.deepEqual(await user.read(), state)
}

async function ticketReads(browser, origin, user) {
  const { page, errors } = await session(browser, origin, user)
  const reads = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (['/api/customers', '/api/tickets', '/api/customers/search', '/api/tickets/search'].includes(path)) {
      reads.push(path)
    }
  })
  await page.goto(origin + '/#customer-register')
  await page.getByText('1–1 of 1 customer').waitFor()
  assert.deepEqual(reads, ['/api/customers/search'])
  await page.locator('#sidebar a[href="#tickets"]').click()
  const quick = page.getByRole('searchbox', { name: 'Search ticket history' })
  const advanced = page.getByRole('button', { name: 'Advanced search' })
  await quick.waitFor()
  await page.locator('.results .row-meta strong').waitFor()
  assert.equal(await advanced.count(), 0)
  assert.deepEqual(reads, ['/api/customers/search', '/api/tickets/search'])
  for (const text of ['fixture', 'EXAMPLE.TEST', '+91 55500 00123', 'synthetic-gst']) {
    await quick.fill(text)
    assert.equal(await page.locator('.customer-match').count(), 0)
    await page.locator('.results .row-meta strong').waitFor()
  }
  await quick.fill('222222')
  await page.getByText('No matching tickets', { exact: true }).waitFor()
  await quick.fill('synthetic-gst')
  await page.locator('.results .record-filter').click()
  await page.locator('.results .filter-popup').getByLabel('Completed', { exact: true }).check()
  await page.locator('.results').getByLabel('Close filters').click()
  await page.locator('.ticket-search-bar .primary').click()
  await page.locator('.new-ticket').getByRole('searchbox').fill('synthetic-gst')
  await page.getByRole('button', { name: /Select customer Test fixture/ }).click()
  const beforeDialog = reads.length
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Ticket Number').waitFor()
  assert.equal(await dialog.getByRole('searchbox').inputValue(), '')
  assert.equal(await dialog.getByLabel('Customer name').inputValue(), 'Test fixture')
  assert.equal(await dialog.getByLabel('Contact number').inputValue(), '5550000123')
  await dialog.locator('[name=requestType]').selectOption('Service')
  await dialog.locator('[name=serviceType]').selectOption({ label: 'On-Call Service' })
  assert.equal(await dialog.getByLabel('Acknowledge email').inputValue(), 'fixture@example.test')
  assert.ok(await dialog.getByRole('button', { name: 'Create ticket' }).isDisabled())
  assert.equal(await dialog.getByLabel('Customer type').inputValue(), 'Company')
  assert.equal(await dialog.getByLabel('GST number').inputValue(), 'SYNTHETIC-GST')
  assert.equal(reads.filter(path => path === '/api/customers').length, 0)
  assert.ok(!reads.slice(beforeDialog).includes('/api/customers/search'))
  page.once('dialog', prompt => prompt.accept())
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('#sidebar a[href="#dashboard"]').click()
  await page.getByText('Ticket overview').waitFor()
  const beforeBack = reads.length
  await page.goBack()
  await page.locator('.results .row-meta strong').first().waitFor()
  assert.equal(await quick.inputValue(), 'synthetic-gst')
  assert.equal(reads.slice(beforeBack).filter(path => path === '/api/customers/search').length, 0)
  await quick.fill('')
  assert.equal(await quick.inputValue(), '')
  await page.locator('.customer-match').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  await page.context().close()
  console.log('PASS deferred tickets, shared customer lookup, route refresh and search retention')
}

async function checkLayout(browser, origin, user) {
  const { page, errors } = await session(browser, origin, user)
  const nav = page.locator('#sidebar nav')
  const panels = page.locator('.overview')
  const shortcuts = panels.locator('[data-layout-item="overview"]')
  const grip = (scope, name) => scope.getByRole('button', { name: 'Move ' + name + '; use arrow keys to move', exact: true })
  const first = async (scope) => scope.locator(':scope > [data-layout-item]').first().getAttribute('data-layout-item')

  await page.goto(origin + '/#dashboard')
  await nav.locator('a[href="#tasks"]').waitFor()
  await shortcuts.waitFor()
  const initial = await shortcuts.locator('.metric').allTextContents()
  const writes = []
  page.on('request', request => {
    if (request.method() !== 'GET') writes.push(request.url())
  })
  await grip(nav, 'Tasks').dragTo(nav.locator('a[href="#dashboard"]'))
  assert.equal(await first(nav), 'tasks')
  assert.equal(await nav.locator('[aria-current]').innerText(), 'Dashboard')
  await page.locator('.overview .fiscal-year').selectOption('custom')
  await page.getByLabel('From', { exact: true }).fill('2026-01-01')
  await grip(panels, 'Overall completion').press('ArrowLeft')
  assert.equal(await first(panels), 'completion')
  assert.equal(await page.getByLabel('From', { exact: true }).inputValue(), '2026-01-01')
  await grip(shortcuts, 'Pending tickets').press('ArrowUp')
  assert.equal(await first(shortcuts), 'Pending tickets')
  assert.deepEqual(await shortcuts.locator('.metric').allTextContents(), [initial[1], initial[0], ...initial.slice(2)])
  assert.deepEqual(writes, [])

  await page.reload()
  await nav.locator('a[href="#tasks"]').waitFor()
  await shortcuts.waitFor()
  assert.equal(await first(nav), 'tasks')
  assert.equal(await first(panels), 'completion')
  assert.equal(await first(shortcuts), 'Pending tickets')
  await shortcuts.locator('.metric').first().click()
  await page.waitForURL('**/#tickets')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('Open menu').click()
  assert.equal(await first(page.locator('#drawer nav')), 'tasks')
  await page.locator('#drawer a[href="#tasks"]').click()
  await page.locator('[data-tc]').waitFor()
  assert.deepEqual(errors, [])
  await page.context().close()
  console.log('PASS browser-local sidebar, dashboard and shortcut order, date retention and navigation')
}

async function desktop(browser, { origin, uiClient, toggle, baselineOrigin }) {
  const { user, date } = await uiClient()
  const baseline = await hostPages(browser, baselineOrigin, user)
  assert.deepEqual(await hostPages(browser, origin, user), baseline)
  await ticketReads(browser, origin, user)
  await checkLayout(browser, origin, user)
  console.log('PASS dashboard, customer history and ticket navigation match unmodified build')
  const { page, errors, tc } = await session(browser, origin, user)
  const nav = page.locator('#sidebar a')
  toggle(false)
  const off = page.waitForResponse((r) => r.url().endsWith('/api/tc/availability'))
  await page.goto(origin + '/#tasks')
  assert.equal((await off).status(), 404)
  const routes = ['dashboard', 'customer-register', 'tickets', 'amc', 'quotation', 'master-data']
  const links = () => nav.evaluateAll(anchors => anchors.map(a => a.hash.slice(1)).sort())
  assert.deepEqual(await links(), [...routes].sort())
  assert.equal(await tc.count(), 0)
  toggle(true)
  const reads = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/tickets') || (request.method() === 'GET' &&
      (path === '/api/tc/state' || path.startsWith('/api/tc/tasks/')))) {
      reads.push(path)
    }
  })
  await page.reload()
  await tc.locator('[data-task=due]').waitFor()
  assert.deepEqual(reads, ['/api/tc/state'])
  assert.deepEqual(await links(), [...routes, 'tasks', 'calendar'].sort())
  await changed(page, () => tc.locator('[data-task=due] input').check())
  await tc.getByText('No open starred tasks.').waitFor()
  await tc.getByRole('tab', { name: 'One' }).click()
  await tc.locator('summary').click()
  await tc.locator('details[open] [data-task=due]').waitFor()
  await tc.getByLabel('Grid view').press('Space')
  await tc.locator('.task-grid [data-task=due]').waitFor()
  await tc.getByLabel('Sort By').selectOption('priority')
  await tc.locator('.record-filter').click()
  await tc.locator('.filter-popup').getByLabel('Completed').check()
  await tc.locator('[data-task=all]').waitFor({ state: 'detached' })
  await tc.locator('details[open] [data-task=due]').waitFor()
  await tc.getByText('Reset filters').click()
  await tc.getByLabel('Close filters').click()
  await tc.locator('.task-grid [data-task=all]').waitFor()
  await page.locator('#sidebar a[href="#calendar"]').click()
  await tc.locator('[data-event=timed]').waitFor()
  assert.equal(await tc.locator('[data-event=due]').count(), 0)
  await tc.locator('[data-slot=all] [data-event=all]').waitFor()
  await tc.getByText('3-day', { exact: true }).click()
  const source = tc.locator('[data-event=timed] .grip')
  const dest = tc.locator('[data-date="' + date + '"][data-slot="1410"]')
  await dest.scrollIntoViewIfNeeded()
  await changed(page, () => source.dragTo(dest))
  await tc.locator('[data-event=timed][data-continued]').waitFor()
  assert.equal(await tc.locator('[data-event=timed]').count(), 2)
  await tc.getByLabel('List view').click()
  await tc.locator('.agenda [data-event=timed][data-continued]').waitFor()
  await tc.locator('.agenda [data-event=all]').waitFor()
  await tc.getByLabel('Sort By').selectOption('az')
  await tc.locator('.agenda [data-event=timed]').first().waitFor()
  assert.equal(await tc.locator('.agenda [data-event=timed]').count(), 2)
  const state = await user.read()
  assert.equal(state.tasks.length, 3)
  assert.deepEqual(state.tasks.find((t) => t.id === 'timed').schedule, {
    date,
    start: 1410,
    duration: 60,
  })
  await changed(page, () => source.press('ArrowUp'))
  await tc.locator('[data-event=timed][data-continued]').waitFor({ state: 'detached' })
  // A task may disappear after search. Keep the user in Calendar on a rejected jump.
  await page.route('**/api/tc/tasks/due', (route) => route.fulfill({ status: 404 }), { times: 1 })
  await tc.getByRole('searchbox').fill('exa mat')
  await tc.locator('.results button').filter({ hasText: 'One' }).click()
  await tc.getByText('Task unavailable.', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).hash, '#calendar')
  await tc.getByRole('searchbox').fill('exa mat')
  reads.length = 0
  await tc.locator('.results button').filter({ hasText: 'One' }).click()
  await tc.locator('details[open] [data-task=due].highlight').waitFor()
  await page.waitForURL('**/#tasks/due')
  assert.deepEqual(reads, ['/api/tc/tasks/due'])
  assert.ok(await tc.locator('.highlight button:focus').count())
  await page.goBack()
  await tc.locator('.agenda [data-event=timed]').waitFor()
  await page.goForward()
  await tc.locator('details[open] [data-task=due].highlight').waitFor()
  assert.deepEqual(reads.slice(1), ['/api/tc/state', '/api/tc/tasks/due'])
  reads.length = 0
  await page.reload()
  await tc.locator('details[open] .task-grid [data-task=due].highlight').waitFor()
  assert.deepEqual(reads, ['/api/tc/tasks/due'])
  await user.send({ type: 'set-star', id: 'all', star: true })
  await changed(page, () => tc.locator('[data-task=all] .star').click(), 409)
  await tc.getByText(/board changed/).waitFor()
  assert.deepEqual((await user.read()).stars.sort(), ['all', 'due'])
  await formRoundTrip(page, tc, user)
  await page.goto(origin + '/#tasks/privateTask')
  await page.getByText('Tasks and Calendar are unavailable.').waitFor()
  await page.locator('#sidebar a[href="#tasks"]').click()
  await tc.locator('[data-task=all]').waitFor()
  await tc.getByRole('searchbox').fill('exact')
  await tc.locator('.results button').first().waitFor()
  user.auth.active = false
  await tc.locator('.results button').first().click()
  await tc.waitFor({ state: 'detached' })
  assert.deepEqual(await links(), [...routes].sort())
  user.auth.active = true
  user.auth.permissions = ['tc:read']
  await page.reload()
  await tc.locator('.task-grid [data-task=all]').waitFor()
  assert.ok(await tc.locator('[data-task=all] input').isDisabled())
  assert.equal(await tc.locator('.grip').count(), 0)
  await tc.locator('[data-task=all]').getByText('View', { exact: true }).click()
  await tc.getByRole('dialog', { name: 'View Task' }).getByText('All day').first().waitFor()
  await page.keyboard.press('Escape')
  toggle(false)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await tc.waitFor({ state: 'detached' })
  assert.deepEqual(await links(), [...routes].sort())
  assert.deepEqual(errors, [])
  await page.context().close()
  toggle(true)
  console.log(
    'PASS navigation, S completion, drag, midnight, keyboard, exact search, 409 refresh, stale access and off',
  )
}

async function mobile(browser, { origin, uiClient }) {
  const { user } = await uiClient()
  const { page, tc, errors } = await session(browser, origin, user, true)
  await page.goto(origin + '/#tickets')
  const quick = page.getByRole('searchbox', { name: 'Search ticket history' })
  await quick.fill('synthetic-gst')
  await page.locator('.results .row-meta strong').first().waitFor()
  const filter = page.getByRole('button', { name: 'Filter tickets' })
  await filter.tap()
  await page.locator('#ticket-search-filters').getByLabel('Priority').selectOption('Normal')
  await filter.tap()
  assert.equal(await quick.inputValue(), 'synthetic-gst')
  await page.locator('.results .row-meta strong').first().waitFor()
  const tickets = page.locator('.panel.results')
  await tickets.getByLabel('Grid view').tap()
  await tickets.locator('.record-filter').tap()
  assert.ok(await tickets.locator('.filter-popup').getByLabel('Normal').isChecked())
  await tickets.locator('.filter-popup').getByLabel('High').tap()
  await tickets.getByLabel('Close filters').tap()
  await filter.tap()
  assert.equal(await page.locator('#ticket-search-filters').getByLabel('Priority').inputValue(), 'both')
  await filter.tap()
  await tickets.locator('.record-filter').tap()
  await tickets.getByText('Reset filters').tap()
  await tickets.getByLabel('Close filters').tap()
  await tickets.locator('article').waitFor()
  await tickets.getByLabel('List view').tap()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.goto(origin + '/#dashboard')
  await page.getByLabel('Open menu').click()
  await page.locator('#drawer a[href="#tasks"]').click()
  const strip = tc.locator('.list-strip')
  await strip.waitFor()
  await page.waitForFunction(
    () => document.querySelector('[data-tc]').shadowRoot.querySelector('link').sheet !== null,
  )
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
  const point = async (locator, portion = 0.5) => {
    const { x, y, width, height } = await locator.boundingBox()
    return { x: x + width * portion, y: y + height / 2 }
  }
  await page.getByLabel('Open menu').tap()
  const menu = page.locator('#drawer nav')
  const dashboard = menu.locator('[href="#dashboard"]')
  const moveTasks = menu.getByRole('button', { name: /^Move Tasks;/ })
  await touch('touchStart', await point(moveTasks))
  await moveTasks.and(page.locator('.dragging')).waitFor()
  await touch('touchMove', await point(dashboard))
  await touch('touchEnd')
  await menu.locator('.nav-item:first-child [href="#tasks"]').waitFor()
  assert.ok(page.url().endsWith('#tasks'))
  await page.getByLabel('Close menu').tap()

  const first = tc.locator('[data-listid=One] .grip')
  const second = tc.locator('[data-listid=Two]')
  const start = await point(first),
    end = await point(second, 0.8)
  assert.ok(end.x < 390)
  await touch('touchStart', start)
  await first.and(page.locator('.dragging')).waitFor()
  await touch('touchMove', end)
  await changed(page, () => touch('touchEnd'))
  await tc.locator('.list-chip:first-of-type[data-listid=Two]').waitFor()
  const before = await user.read()
  assert.equal(before.lists[0].id, 'Two')
  const label = await point(tc.locator('[data-listid=One] [role=tab]'))
  await touch('touchStart', label)
  for (let i = 1; i <= 7; i++) await touch('touchMove', { x: label.x - i * 18, y: label.y })
  await touch('touchEnd')
  await page.waitForFunction(
    () =>
      document.querySelector('[data-tc]').shadowRoot.querySelector('.list-strip').scrollLeft >
      0,
  )
  assert.deepEqual(await user.read(), before)
  assert.deepEqual(errors, [])
  await page.context().close()
  console.log(
    'PASS touch emulation 390x844 drawer, 420ms hold and reorder, label swipe scroll without mutation',
  )
}

export async function browserTests(suite) {
  for (const [name, executablePath] of engines) {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--disable-background-networking',
        '--no-first-run',
        '--disable-component-update',
        '--disable-sync',
        '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    })
    try {
      console.log(name, browser.version())
      await desktop(browser, suite)
      await mobile(browser, suite)
    } finally {
      await browser.close()
    }
  }
}
