import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { newQuotation } from '../../frontend/src/quotation.js'
import { stage, grantTeamTables } from './stage.mjs'

const sizes = [
  [1920, 1080],
  [1366, 768],
  [768, 1024],
  [412, 915],
  [390, 844],
  [360, 800],
  [320, 568],
]
const screens = [
  ['dashboard', 'Dashboard'],
  ['customer-register', 'Customer Register', 'Add Customer', 'View'],
  ['tickets', 'Ticket History', 'New Ticket', 'View Tickets'],
  ['quotation', 'Quotation History', 'New Quotation', 'View Quotation'],
  ['amc', 'AMC History', 'New AMC', 'View AMC', 'Edit AMC'],
  ['master-data', 'Master Data', 'Add Product', 'View Product'],
  ['master-data', 'Master Data', 'Add Service', 'View Service'],
  ['tasks', 'Tasks', 'New Task'],
  ['calendar', 'Calendar', 'New Task'],
]

async function seed(db, origin) {
  const name = 'Sample Workshop'
  for (let i = 0; i < 12; i++) {
    const id = 'iTSS2026-2027/' + String(i + 1).padStart(4, '0') + 'SE'
    const customer = {
      key: 'sample-' + i,
      name: name + ' ' + i,
      mobile: '90000000' + String(i).padStart(2, '0'),
      email: 'sample' + i + '@example.invalid',
    }
    await db.execute(
      'INSERT INTO customers (customer,name,contact,mobile,whatsapp,email,address) VALUES (?,?,?,?,?,?,?)',
      [customer.key, customer.name, 'Demo Contact', customer.mobile, '', customer.email, 'Chennai'],
    )
    await db.execute(
      "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,?,?,?,?,?,'Chennai','IT','Normal',?,'Printer','Demo','M12','Sample repair',NOW(),'Pending')",
      [
        id,
        customer.key,
        customer.name,
        'Demo Contact',
        customer.mobile,
        customer.email,
        i === 0 ? 'AMC' : 'Service request',
      ],
    )
    if (i === 0) {
      const contract = {
        number: 'iTSS2026-2027/AMC-0001',
        ticketId: id,
        customer,
        address: 'Chennai',
        gst: '',
        type: 'New',
        receiver: customer.name,
        person: 'Demo',
        visits: '4',
        breakdowns: '6',
        category: 'Comprehensive',
        date: '2026-12-28',
        time: '10:00',
        start: '2026-12-28',
        expiry: '2027-12-27',
        items: [
          {
            description: 'Printer',
            model: 'M12',
            serial: 'S1',
            quantity: '1',
            rate: '1000',
            hsn: '85044010',
          },
        ],
      }
      await db.execute(
        'INSERT INTO amc_contracts (ticketId,contractNo,details,revision) VALUES (?,?,?,UUID())',
        [id, contract.number, JSON.stringify(contract)],
      )
    }
    for (const [table, kind] of [
      ['products', 'HSN'],
      ['service_catalog', 'SAC'],
    ]) {
      await db.query(
        "INSERT INTO ?? (name,department,displayOrder,active,classificationCode,classificationType,description) VALUES (?,'IT',?,1,?,?,'Sample description')",
        [table, kind + ' sample ' + i, i, String(900000 + i), kind],
      )
    }
    const quote = newQuotation()
    quote.name = customer.name
    Object.assign(quote.items[0], { name: 'Printer', price: '1000' })
    const response = await fetch(origin + '/api/quotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quote, revision: 0 }),
    })
    assert.equal(response.status, 201)
  }
}

// Inside the browser, examine the document and the Tasks/Calendar shadow tree.
// Local scrolling is allowed for panels that are designed to scroll.
async function measure(root) {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const issues = new Set()
  const bounds = (el) => el.getBoundingClientRect()
  const fit = (a, b) =>
    a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  if (document.documentElement.scrollWidth > innerWidth + 1) issues.add('page wider than viewport')
  const box = bounds(root)
  if (root.matches('dialog,[popover],[role=menu]') && !fit(box, screen)) issues.add('panel outside viewport')
  const owner = root.parentElement?.closest('dialog')
  if (owner && !fit(box, bounds(owner)))
    issues.add(
      'popup outside dialog ' +
        root.className +
        ' ' +
        [
          box.left,
          box.top,
          box.right,
          box.bottom,
          bounds(owner).left,
          bounds(owner).top,
          bounds(owner).right,
          bounds(owner).bottom,
        ].map(Math.round),
    )
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
  const elements = [...root.querySelectorAll('*')].filter(visible)
  const scrollers = [root, ...elements].filter(
    (el) =>
      el.clientHeight &&
      el.scrollHeight > el.clientHeight + 2 &&
      /auto|scroll/.test(getComputedStyle(el).overflowY) &&
      !el.matches('textarea,select'),
  )
  const controls = elements.filter(
    (el) =>
      el.matches('button,a[href],input,select,textarea,summary,[role=menuitem]') &&
      !el.disabled &&
      !el.matches('[type=hidden],[type=file]') &&
      !el.closest('[inert]') &&
      getComputedStyle(el).opacity !== '0',
  )
  const hit = new Set()
  // Compare interactive siblings. Ignore intentional overlays such as icons
  // inside fields and the custom sort button covering its native select.
  const buttons = controls.filter(
    (el) => el.matches('button,[role=menuitem]') && getComputedStyle(el).position !== 'absolute',
  )
  for (const [index, a] of buttons.entries()) {
    const first = bounds(a)
    for (const b of buttons.slice(index + 1)) {
      if (a.parentElement !== b.parentElement) continue
      const second = bounds(b)
      if (
        Math.min(first.right, second.right) - Math.max(first.left, second.left) > 2 &&
        Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > 2
      )
        issues.add(
          'overlapping buttons ' +
            a.textContent.trim().slice(0, 25) +
            ' / ' +
            b.textContent.trim().slice(0, 25),
        )
    }
  }
  const next = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  function sample() {
    for (const el of controls) {
      const rect = bounds(el)
      if (rect.width < 6 || rect.height < 6 || !fit(rect, screen)) continue
      const tree = el.getRootNode()
      const top = tree.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      if (!top || (!el.contains(top) && !top.contains(el))) continue
      hit.add(el)
      if (
        el.matches('button,[role=menuitem]') &&
        el.scrollWidth > el.clientWidth + 2 &&
        getComputedStyle(el).overflowX === 'hidden' &&
        getComputedStyle(el).textOverflow !== 'ellipsis'
      )
        issues.add('clipped button ' + (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40))
    }
  }
  sample()
  if (owner && root.matches('[popover]')) {
    const top = owner.scrollTop
    owner.scrollTop = top > 0 ? top - 18 : 18
    await next()
    if (!fit(bounds(root), bounds(owner))) issues.add('popup leaves dialog on scroll')
    owner.scrollTop = top
    await next()
  }
  for (const el of scrollers) {
    const start = el.scrollTop
    el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
    await next()
    // A paged dialog can receive its final row while scrolling.
    if (el.scrollTop < el.scrollHeight - el.clientHeight - 2) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
      await next()
    }
    sample()
    if (el.scrollTop < el.scrollHeight - el.clientHeight - 2)
      issues.add('unreachable scroll end ' + el.className)
    el.scrollTop = start
    await next()
  }
  if (controls.length && !hit.size) issues.add('no reachable controls')
  return { issues: [...issues], controls: hit.size, scrolls: scrollers.length }
}

const button = (root, name) => root.getByRole('button', { name, exact: true })
async function matrix(page, origin, width, theme) {
  const dialog = page.locator('dialog[open]:visible').last()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (prompt) => prompt.accept())
  await page
    .context()
    .route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
  page.setDefaultTimeout(5000)
  const stats = { pages: 0, dialogs: 0, menus: 0, checks: 0, controls: 0, scrolls: 0 }
  let current
  async function check(label, root) {
    current = label
    await root.waitFor()
    const result = await root.evaluate(measure)
    for (const problem of result.issues) errors.push(label + ' ' + problem)
    stats.checks++
    stats.controls += result.controls
    stats.scrolls += result.scrolls
  }
  async function popovers(root, label) {
    for (const trigger of await root
      .locator('button[popovertarget]:visible:not([popovertargetaction=hide])')
      .all()) {
      await trigger.click()
      const panel = root.locator('[popover]:popover-open').last()
      await check(label + ' dropdown', panel)
      stats.menus++
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  async function checkHint(search, full, compact, useCompact) {
    const hint = await search.evaluate(async (input) => {
      await document.fonts.ready
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const style = getComputedStyle(input)
      const text = getComputedStyle(input, '::placeholder')
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.font = text.font || text.fontSize + ' ' + text.fontFamily
      return {
        width: input.getBoundingClientRect().width
          - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth)
          - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        required: ctx.measureText(input.placeholder).width,
        value: input.placeholder,
        description: input.getAttribute('aria-description'),
      }
    })
    assert.ok(hint.required <= hint.width, current + ' clipped hint: ' + JSON.stringify(hint))
    assert.equal(hint.value, useCompact ? compact : full, current + ' search hint')
    assert.equal(hint.description, useCompact ? full : null)
  }
  async function form(label, open) {
    current = label
    await open.click()
    await dialog.waitFor()
    if (label === 'Add Customer View') await dialog.locator('.customer-activity').waitFor()
    await check(label, dialog)
    if (['New Ticket form', 'New AMC form', 'New Quotation form'].includes(label)) {
      await checkHint(
        dialog.getByRole('searchbox', { name: 'Search customers', exact: true }),
        'Search customers by name, phone, GST or email', 'Search customers', width <= 412,
      )
    }
    if (label === 'New Quotation form') {
      await checkHint(
        dialog.getByRole('combobox', { name: 'Search by ticket number (optional)' }),
        'Search by ticket number', 'Ticket number', width === 320,
      )
    }
    stats.dialogs++
    await page.keyboard.press('Tab')
    const within = await dialog.evaluate((el) => {
      const focused = el.getRootNode().activeElement
      return !focused || focused === document.body || el.contains(focused)
    })
    assert.ok(within, label + ' focus escaped dialog')
    await page.keyboard.press('Shift+Tab')
    await popovers(dialog, label)
    if (label === 'New Ticket View Tickets') {
      const docs = dialog.locator('.oc-docs')
      for (const [caption, selector] of [
        ['Product Receipt', 'product-receipt'],
        ['Delivery Challan', 'delivery-challan'],
        ['Service Report', 'call-workflow'],
      ]) {
        current = caption
        await button(docs, caption).click()
        const panel = page.locator('dialog.' + selector + '[open]')
        await check(caption, panel)
        stats.dialogs++
        if (caption === 'Service Report') await button(panel, 'Back to tickets').click()
        else await panel.getByLabel('Close', { exact: true }).click()
        await panel.waitFor({ state: 'hidden' })
      }
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  try {
    await page.goto(origin + '/#dashboard')
    const toggle = page.locator('.theme-toggle')
    await toggle.waitFor()
    if (!(await toggle.getAttribute('aria-label').then((value) => value.toLowerCase().startsWith(theme))))
      await toggle.click()
    for (const [route, heading, create, view, edit = 'Edit'] of screens) {
      const label = create || heading
      current = label + ' navigation'
      if (await button(page, 'Open menu').isVisible()) {
        await button(page, 'Open menu').tap()
        await check('mobile navigation', page.getByRole('dialog', { name: 'Navigation' }))
      }
      const nav = page.locator('nav:visible a[href="#' + route + '"]')
      await nav.click()
      const area =
        route === 'calendar' || route === 'tasks'
          ? page.locator('[data-tc] .board-content').locator('..').locator('..')
          : page.locator('main')
      await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor()
      if (create === 'Add Service') await page.getByRole('tab', { name: /Services/ }).click()
      if (view) await area.locator('.customer-menu-trigger:visible').first().waitFor()
      if (route === 'dashboard') await area.locator('a[href="#new-ticket"]:visible').waitFor()
      assert.equal(
        await page
          .locator('.theme-toggle')
          .getAttribute('aria-label')
          .then((value) => value.toLowerCase().startsWith(theme)),
        true,
      )
      await check(label + ' page', area)
      if (route === 'amc') {
        await checkHint(
          area.getByRole('searchbox', { name: 'Search AMC history' }),
          'Search by AMC number, customer or product', 'Search AMC', width <= 412,
        )
      }
      stats.pages++
      const extra = area.locator('.ticket-filter-toggle:visible')
      if (await extra.isVisible()) {
        await extra.click()
        await check(label + ' extra filters', area)
        await extra.click()
      }
      if (route === 'calendar' && !(await area.locator('.calendar-controls').isVisible()))
        await area.locator('.month').click()
      await popovers(area, label)
      if (view) {
        const grid = button(area, 'Grid view')
        if (await grid.isVisible()) {
          await grid.click()
          await check(label + ' grid', area)
          await button(area, 'List view').click()
        }
        const last = area.locator('.customer-menu-trigger:visible').last()
        await last.press('Enter')
        const actions = page.locator('[role=menu]:visible').last()
        await check(label + ' last actions', actions)
        await page.keyboard.press('Escape')
        await actions.waitFor({ state: 'hidden' })
        stats.menus++
        for (const item of [view, edit]) {
          current = label + ' menu ' + item
          const trigger = area.locator('.customer-menu-trigger:visible').first()
          await trigger.click()
          const menu = page.locator('[role=menu]:visible').last()
          await check(current, menu)
          stats.menus++
          await form(label + ' ' + item, menu.getByRole('menuitem', { name: item, exact: true }))
        }
      }
      if (route === 'tasks') {
        await area.getByRole('tab', { name: 'Maintenance', exact: true }).click()
        for (const option of ['view', 'edit']) {
          current = 'task ' + option
          await area.locator('[data-task] select').first().selectOption(option)
          await check(current, dialog)
          stats.dialogs++
          await page.keyboard.press('Escape')
          await dialog.waitFor({ state: 'hidden' })
        }
      }
      if (create) await form(label + ' form', button(area, create).first())
      if (route === 'calendar') {
        const grid = button(area, 'Grid view')
        if (await grid.isVisible()) await grid.click()
        for (const period of ['3-day', 'Day']) {
          await button(area, period).click()
          await check('Calendar ' + period, area)
          const accent = theme === 'dark' ? 'rgb(139, 227, 194)' : 'rgb(7, 86, 62)'
          const today = theme === 'dark' ? 'rgb(21, 33, 31)' : 'rgb(247, 251, 249)'
          for (const selector of ['.bar > button', '.period button[aria-pressed=true]']) {
            const control = area.locator(selector).first()
            assert.equal(await control.evaluate((el) => getComputedStyle(el).color), accent, selector)
          }
          const header = area.locator('.week-header .current').first()
          assert.equal(await header.evaluate((el) => getComputedStyle(el).backgroundColor), today)
          assert.equal(await button(area, period).getAttribute('aria-pressed'), 'true')
        }
      }
    }
    assert.deepEqual(errors, [])
    return stats
  } catch (error) {
    console.error('FAILED', width, theme, current, errors.slice(0, 5))
    throw error
  }
}

await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const auth = {
    active: true,
    permissions: ['tc:read', 'tc:write'],
    zone: 'Asia/Kolkata',
    workspace: randomUUID(),
    member: randomUUID(),
    binding: randomUUID(),
    csrf: randomUUID(),
  }
  const { origin } = await serve((base) =>
    host.after(hostPool, { origin: base, pool: featurePool, enabled: () => true, resolveAccess: () => auth }),
  )
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  await seed(admin, origin)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    const setup = await browser.newPage()
    await setup.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    setup.setDefaultTimeout(6000)
    await setup.goto(origin + '/#tasks')
    const tasks = setup.locator('[data-tc]')
    await tasks.locator('.add-list').click()
    await tasks.getByLabel('List name').fill('Maintenance')
    await tasks.getByLabel('List name').press('Enter')
    await button(tasks, 'New Task').click()
    await tasks.getByLabel('Title', { exact: true }).fill('Sample service visit')
    await tasks.locator('dialog[open] [type=submit]').click()
    await tasks.locator('[data-task]').first().waitFor()
    await setup.close()
    for (const [width, height] of sizes.slice().reverse()) {
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({
          viewport: { width, height },
          hasTouch: width <= 768,
          isMobile: width <= 768,
          serviceWorkers: 'block',
        })
        try {
          console.log(
            'PASS responsive',
            width,
            theme,
            JSON.stringify(await matrix(page, origin, width, theme)),
          )
        } finally {
          await page.close()
        }
      }
    }
  } finally {
    await browser.close()
  }
})
