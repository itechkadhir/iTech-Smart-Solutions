import { localSigning } from './agreements.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { board } from '../../backend/tc/store.mjs'
import { insertCustomers } from '../../backend/customerLookup.js'
import { customerActivity } from '../../backend/readModels.js'
import { chromium } from 'playwright-core'
import { checkReads, checkInteractions } from './p4.mjs'
import { checkBoardOrders, checkViews } from './recordControls.mjs'

const p4 = process.argv.includes('--p4')

// The harness creates a new, private data directory and verifies its identity.
await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const signing = await localSigning(serve, hostPool)
  const { origin } = await serve((url) =>
    host.team(hostPool, { pool: featurePool, port: new URL(url).port, signatures: signing(url) }),
  )
  const api = async (path, options) => {
    const response = await fetch(origin + '/api/' + path, options)
    assert.equal(response.status, 200, path)
    return response.json()
  }
  const batch = Array.from({ length: 5000 }, (_, i) => ({
    customer: 'synthetic-' + i,
    name: 'Sample ' + i,
    address: 'multi-byte தமிழ் '.repeat(8),
    mobile: '555000' + String(i).padStart(4, '0'),
  }))
  const post = (customers) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customers }),
  })
  const start = performance.now()
  assert.deepEqual(await api('customers/import', post([...batch.slice(0, -1), batch[0]])), {
    imported: 4999,
    skipped: 1,
  })
  console.log('5,000 input rows, import ms', Math.round(performance.now() - start))
  const customers = await api('customers')
  assert.equal(customers[0].serial, 4999)
  assert.equal(customers.at(-1).customer, batch[0].customer)
  const page = await api('customers?view=page')
  assert.equal(page.total, customers.length)
  const more = await api('customers?view=page&before=' + page.next)
  assert.deepEqual(
    [...page.rows, ...more.rows].map((c) => c.customer),
    customers.slice(0, 128).map((c) => c.customer),
  )

  // Simulate a racing insert after preflight. Roll back the entire test transaction.
  const db = await hostPool.getConnection()
  try {
    await db.beginTransaction()
    const other = { ...customers[0], customer: 'additional' }
    assert.equal(await insertCustomers(db, [other, customers[0]], new Set()), 1)
  } finally {
    await db.rollback()
    db.release()
  }
  let attempts = 0
  const fault = await serve(() =>
    host.before({
      async getConnection() {
        const db = await hostPool.getConnection()
        return {
          beginTransaction: () => db.beginTransaction(),
          commit: () => db.commit(),
          rollback: () => db.rollback(),
          release: () => db.release(),
          escape: db.escape.bind(db),
          format: db.format.bind(db),
          query(sql, values) {
            if (sql.startsWith('INSERT') && ++attempts === 3) return [{ warningStatus: 1 }]
            return db.query(sql, values)
          },
        }
      },
    }),
  )
  const failure = await fetch(
    fault.origin + '/api/customers/import',
    post(Array.from({ length: 257 }, (_, i) => ({ customer: 'rollback-' + i }))),
  )
  assert.equal(attempts, 3)
  assert.equal(failure.status, 400)
  const [[count]] = await admin.query('SELECT COUNT(*) AS total FROM customers')
  assert.equal(count.total, 4999)
  console.log(
    'PASS input order, duplicate fallback, final-batch warning and atomic rollback',
  )

  for (let offset = 0; offset < 1500; offset += 100) {
    const rows = Array.from({ length: 100 }, (_, i) => {
      const n = offset + i
      const customer = batch[n % 10]
      return [
        'ticket-' + n,
        customer.customer,
        customer.name,
        '',
        customer.mobile,
        '',
        customer.address,
        'IT',
        'Normal',
        'Project',
        '',
        '',
        '',
        n % 3 ? 'Test' : 'Long description '.repeat(20),
        '2026-03-31 18:30:00',
        '2026-03-31 18:30:00.' + String(n).padStart(6, '0'),
      ]
    })
    await admin.query(
      `INSERT INTO tickets
      (id,customer,name,contact,mobile,email,address,department,priority,requestType,
       product,brand,model,issue,date,createdAt) VALUES ?`,
      [rows],
    )
  }
  const original = await api('tickets')
  const summary = await api('tickets?view=summary')
  const list = await api('tickets?view=list')
  assert.deepEqual(
    list.map((t) => t.id),
    original.map((t) => t.id),
  )
  const { editVersion, ...detail } = await api('tickets/ticket-4')
  assert.match(editVersion, /^[a-f0-9]{64}$/)
  assert.deepEqual(
    detail,
    original.find((t) => t.id === 'ticket-4'),
  )
  assert.deepEqual(
    summary,
    original.map(({ date, status }) => ({ date, status })),
  )
  const bytes = (rows) => Buffer.byteLength(JSON.stringify(rows))
  console.log('Ticket bytes full / list / summary', ...[original, list, summary].map(bytes))
  const history = await api('customers/1/history')
  const activity = []
  let next
  do {
    const result = await api(
      'customers/1/history?view=page' + (next ? '&before=' + next : ''),
    )
    activity.push(...result.rows)
    next = result.next
  } while (next)
  assert.equal(activity.length, 150)
  assert.deepEqual(activity, history)
  assert.equal(
    (await fetch(origin + '/api/customers/1/history?view=page&before=bad')).status,
    400,
  )
  console.log('PASS stable customer cursors, all ticket detail and summary reads')
  await checkPlans(admin)
  if (p4) await checkReads({ api, customers, list, summary, admin, origin })

  const access = await fetch(origin + '/api/tc/availability')
  const { binding, csrf } = await access.json()
  const headers = {
    origin,
    'Content-Type': 'application/json',
    cookie: access.headers.get('set-cookie').split(';')[0],
    'X-TC-Binding': binding,
    'X-CSRF-Token': csrf,
  }
  await api('tc/state', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      expectedRevision: 0,
      action: { type: 'new-list', id: 'bulk', name: 'Bulk' },
    }),
  })
  const [[owner]] = await admin.query('SELECT workspace, member_ref FROM tc_lists')
  const identity = {
    workspace: owner.workspace,
    board: owner.member_ref,
    member: randomUUID(),
  }
  for (let start = 0; start < 2000; start += 100) {
    const tasks = Array.from({ length: 100 }, (_, i) => {
      const n = start + i
      const details = {
        title: 'Task ' + n,
        scope: 'work',
        priority: 'normal',
        repeat: 'none',
        parentId: null,
        notes: '',
        due: null,
        schedule: null,
        completedAt: null,
        successorId: null,
        deletedAt: null,
      }
      return [
        owner.workspace,
        owner.member_ref,
        'task-' + n,
        'bulk',
        n,
        JSON.stringify(details),
      ]
    })
    await admin.query('INSERT INTO tc_tasks VALUES ?', [tasks])
  }
  const commands = []
  const tracedPool = {
    async getConnection() {
      const db = await featurePool.getConnection()
      return new Proxy(db, {
        get(target, key) {
          if (typeof target[key] !== 'function') return target[key]
          return (...args) => {
            if (key !== 'release') commands.push(args[0] ?? key)
            return target[key](...args)
          }
        },
      })
    },
  }
  const change = {
    expectedRevision: 1,
    action: {
      type: 'move-task',
      listId: 'bulk',
      id: 'task-0',
      target: 'task-1999',
      before: false,
    },
  }
  const t0 = performance.now()
  const moved = await board(tracedPool, identity, change, async () => {})
  assert.equal(commands.length, 24)
  assert.ok(commands.every((sql) => !sql.includes('INSERT INTO tc_revisions')))
  console.log(
    '2,000 row move commands / ms',
    commands.length,
    Math.round(performance.now() - t0),
  )
  assert.equal(moved.tasks.at(-1).id, 'task-0')
  assert.deepEqual(await api('tc/state', { headers }), moved)
  commands.length = 0
  await assert.rejects(
    board(tracedPool, identity, change, async () => {}),
    { tcStatus: 409 },
  )
  assert.ok(commands.every((sql) => !sql.includes('tc_tasks')))
  assert.equal((await api('tc/search?q=task', { headers })).length, 100)
  if (p4) await checkBoardOrders(api, headers, moved.revision)
  console.log('PASS persisted move, early stale revision rejection and search cap')
  await browserChecks(origin)
})

async function checkPlans(db) {
  const plan = async (query) => {
    const [rows] = await db.query('EXPLAIN ' + query)
    return rows.map(({ type, key, rows }) => [type, key, Number(rows)])
  }
  const page = await plan(`SELECT serial, name FROM customers
    WHERE hiddenFromHistory=0 AND serial<4000 ORDER BY serial DESC LIMIT 65`)
  console.log('Customer page plan', page)
  // Compare possible indexes on a disposable copy only, never on the application table.
  await db.query('CREATE TEMPORARY TABLE trial LIKE tickets')
  await db.query('INSERT INTO trial SELECT * FROM tickets')
  const query = 'SELECT id,date,issue FROM trial ORDER BY createdAt DESC'
  const activity = `SELECT id,date,issue FROM trial
    WHERE customer='synthetic-0' AND BINARY customer='synthetic-0'
    ORDER BY date DESC,createdAt DESC,id DESC LIMIT 65`
  const fullHistory = async () => {
    let result
    await customerActivity(
      {
        async execute(sql, params) {
          result = await plan(db.format(sql.replace('JOIN tickets', 'JOIN trial'), params))
          return [[]]
        },
      },
      1,
      true,
    )
    return result
  }
  const original = await Promise.all([plan(query), plan(activity), fullHistory()])
  await db.query(
    'ALTER TABLE trial ADD INDEX by_created (createdAt,id), ADD INDEX by_customer (customer,date,createdAt,id)',
  )
  const candidate = await Promise.all([plan(query), plan(activity), fullHistory()])
  console.log(
    'List, exact-ID and complete history plans',
    JSON.stringify({ original, candidate }),
  )
}

async function browserChecks(origin) {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    if (p4) await checkViews(browser, origin)
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(8000)
    await page.clock.install()
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.addInitScript(() => {
      window.longTasks = []
      new PerformanceObserver((entries) => {
        window.longTasks.push(...entries.getEntries().map((entry) => entry.duration))
      }).observe({ type: 'longtask' })
    })
    await page.goto(origin + '/#tickets')
    const navigation = page.locator('.results .customer-pages')
    await navigation.waitFor()
    if (p4) await checkInteractions(page)
    await page.evaluate(() => {
      window.longTasks = []
    })
    assert.ok(await navigation.getByLabel('Previous').isDisabled())
    await navigation.getByLabel('Page 150', { exact: true }).click()
    await page.getByLabel('Actions for ticket ticket-0', { exact: true }).waitFor()
    assert.equal(await page.locator('.results article').count(), 10)
    await navigation.getByLabel('Page 1', { exact: true }).click()
    await page.getByLabel('Actions for ticket ticket-1499', { exact: true }).waitFor()
    await navigation.getByLabel('Next').press('Enter')
    await page.getByLabel('Actions for ticket ticket-1489', { exact: true }).waitFor()
    const visible = await page.locator('.results article').count()
    assert.equal(visible, 10)
    console.log(
      'Ticket page change max long task ms',
      await page.evaluate(() => Math.max(0, ...window.longTasks)),
    )
    const trigger = page.getByLabel('Actions for ticket ticket-1489', { exact: true })
    await trigger.press('ArrowDown')
    const menu = page.getByRole('menu', { name: 'Ticket actions' })
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['View Tickets', 'Edit', 'Delete'])
    await page.keyboard.press('ArrowUp')
    assert.equal(await menu.locator(':focus').innerText(), 'Delete')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    assert.ok(await trigger.evaluate(button => button === document.activeElement))
    await page.keyboard.press('Tab')
    assert.equal(await page.locator('article:focus-within .row-meta strong').innerText(), 'ticket-1488')
    await page.keyboard.press('Shift+Tab')
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Actions for ticket ticket-1489')
    await navigation.getByLabel('Previous').press('Space')
    await page.getByLabel('Actions for ticket ticket-1499', { exact: true }).waitFor()
    assert.equal(await page.locator('.results article').count(), 10)
    await page.locator('#sidebar a[href="#customer-register"]').click()
    await page.getByLabel('Search customer history').fill('5550000000')
    await page.locator('.customer-summary').getByText('Sample 0', { exact: true }).click()
    await page.locator('.customer-view').waitFor()
    assert.match(await page.locator('.customer-record').innerText(), /Sample 0/)
    await page.locator('.customer-activity tbody tr').first().waitFor()
    const activity = page.locator('.customer-view .customer-pages')
    for (let i = 1; i < 30; i++) {
      await activity.getByLabel('Next').click()
      await page.getByText('ticket-' + (1490 - i * 50), { exact: true }).waitFor()
      assert.equal(await page.locator('.customer-activity tbody tr').count(), 5)
    }
    await page.getByText('ticket-0', { exact: true }).waitFor()
    assert.ok(await activity.getByLabel('Next').isDisabled())
    await activity.getByLabel('Previous').click()
    await page.getByText('ticket-50', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.locator('#sidebar a[href="#tasks"]').click()
    await page.getByRole('tab', { name: 'Bulk' }).waitFor()
    await page.evaluate(() => {
      window.longTasks = []
    })
    await page.getByRole('tab', { name: 'Bulk' }).click()
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    const rendered = await page.locator('[data-task]').count()
    assert.ok(rendered > 1 && rendered < 130)
    console.log(
      'List open max long task ms',
      await page.evaluate(() => Math.max(0, ...window.longTasks)),
    )
    const star = page.locator('[data-task=task-1] .star')
    await star.click()
    await page.locator('[data-task=task-1] .star[aria-pressed=true]').waitFor()
    assert.ok(await star.evaluate((e) => e.matches(':focus')))
    await page.getByRole('searchbox').fill('Task 1999')
    await page.locator('.results button').filter({ hasText: 'Task 1999' }).click()
    await page.locator('.highlight[data-task=task-1999]').waitFor()
    await checkResume(page)
    assert.deepEqual(errors, [])
    console.log(
      'PASS first, next, final and previous pages, search outside page, focus, visible tickets/tasks',
      visible,
      rendered,
    )
  } finally {
    await browser.close()
  }
}

async function checkResume(page) {
  const checks = []
  await page.route('**/api/tc/availability', (route) => {
    checks.push(route.request().method())
    return route.fulfill({ status: 403 })
  })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await page.locator('[data-tc]').waitFor({ state: 'hidden' })
  await page.clock.fastForward(31000)
  assert.equal(checks.length, 0)
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.locator('[data-tc]').waitFor({ state: 'detached' })
  assert.deepEqual(checks, ['GET'])
  console.log('PASS hidden polling suspended, denied resume hides the feature')
}
