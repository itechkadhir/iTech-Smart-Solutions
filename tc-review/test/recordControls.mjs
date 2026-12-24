import { chooseTicketAction } from './ticketMenu.mjs'
import assert from 'node:assert/strict'
import { modules } from '../../shared/recordOptions.mjs'
import { projectTasks } from '../../shared/tc/presentation.mjs'

const ids = (rows) => rows.map((row) => row.id)

// The fixture owns this database. Reset changed records before the workflow tests.
export async function checkOrders({ read, admin, origin, post }) {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')

  async function checkPages(path, params, expected, field = 'id', maxPages = Infinity) {
    let before
    let offset = 0
    do {
      const result = await read(path, { ...params, paged: true, before })
      if (!before && path !== 'customers/1/history') {
        assert.equal(result.total, expected.length)
      }
      const actual = result.rows.map((row) => row[field])
      assert.deepEqual(actual, expected.slice(offset, offset + 10), path + ' at ' + offset)
      offset += actual.length
      before = result.next
      assert.equal(before != null, offset < expected.length)
    } while (before != null && offset < maxPages * 10)
  }

  const latest = await read('customers/search', { history: true, paged: true })
  assert.equal(latest.total, 4999)
  assert.deepEqual(latest.rows.map((row) => row.serial), Array.from({ length: 10 }, (_, i) => 4999 - i))
  const next = await read('customers/search', { history: true, paged: true, before: latest.next })
  assert.equal(next.rows[0].serial, 4989)
  assert.equal(latest.rows[0].type, 'Company')
  await admin.query("UPDATE customers SET type='Individual' WHERE serial <= 13")
  const history = { history: true, customerType: 'Individual' }
  const people = Array.from({ length: 13 }, (_, index) => 13 - index)
  await checkPages('customers/search', history, people, 'serial')
  await checkPages('customers/search', { ...history, term: '5550000', sort: 'serialAsc' },
    [...people].reverse(), 'serial')
  const companies = await read('customers/search', { history: true, customerType: 'Company' })
  assert.equal(companies.total, 4986)
  await admin.query("UPDATE customers SET type='Company' WHERE serial <= 13")
  await admin.query(
    "UPDATE customers SET name = CASE WHEN serial=1 THEN '' ELSE 'Same' END WHERE serial <= 131",
  )
  for (const sort of Object.keys(modules.customers.sorts)) {
    const rows = []
    let before
    do {
      const result = await read('customers/search', { term: '5550000', sort, before })
      rows.push(...result.rows)
      before = result.next
    } while (before)
    const keys = rows.map((c) => c.serial)
    await checkPages('customers/search', { term: '5550000', sort }, keys, 'serial', 3)
    assert.equal(keys.length, 1000)
    assert.equal(new Set(keys).size, 1000)
    if (sort === 'az' || sort === 'za') {
      assert.equal(keys.at(-1), 1)
      const labels = rows.slice(0, -1).map((c) => c.name)
      const expected = [...labels].sort()
      assert.deepEqual(labels, sort === 'az' ? expected : expected.reverse())
      assert.deepEqual(keys.filter((key) => key <= 131).slice(0, 3), [131, 130, 129])
    } else
      assert.deepEqual(
        keys,
        [...keys].sort((a, b) => (sort ? a - b : b - a)),
      )
  }
  await admin.query(
    "UPDATE customers SET name=CONCAT('Sample ', serial - 1) WHERE serial <= 131",
  )
  await admin.query(`UPDATE tickets SET
    priority = IF(id IN ('ticket-0','ticket-1'), 'High', 'Normal'),
    status = CASE id WHEN 'ticket-0' THEN 'Completed' WHEN 'ticket-10' THEN 'Pending' ELSE 'New' END,
    date = IF(id='ticket-20', '2026-01-01', date)`)
  const first = {
    '': 'ticket-1499',
    dateAsc: 'ticket-20',
    latest: 'ticket-1499',
    oldest: 'ticket-0',
    priority: 'ticket-1',
    status: 'ticket-1499',
    az: 'ticket-1490',
    za: 'ticket-1499',
  }
  for (const sort of Object.keys(modules.tickets.sorts)) {
    const page = await read('tickets/search', { sort })
    const keys = await read('tickets/search', { sort, expanded: true })
    assert.equal(keys[0], first[sort])
    assert.equal(keys.length, 1500)
    await checkPages('tickets/search', { sort }, keys, 'id', sort ? 3 : Infinity)
    assert.deepEqual(ids(page.rows), keys.slice(0, 60))
    if (sort === 'status') assert.deepEqual(keys.slice(-2), ['ticket-10', 'ticket-0'])
    if (!(sort in modules.activity.sorts)) continue
    const history = await read('tickets/history', { key: 'id:synthetic-0', sort })
    const activity = []
    let before
    do {
      const result = await read('customers/1/history', { sort, before })
      activity.push(...result.rows.map((row) => row.reference))
      before = result.next
    } while (before)
    await checkPages('tickets/history', { key: 'id:synthetic-0', sort }, ids(history))
    await checkPages('customers/1/history', { sort }, activity, 'reference')
    assert.deepEqual(activity, ids(history))
    assert.deepEqual(
      activity,
      keys.filter((key) => key.endsWith('0')),
    )
  }
  const filters = {
    statuses: ['Completed', 'Pending'],
    priorities: ['Normal', 'High'],
    sort: 'oldest',
  }
  const selected = await read('tickets/search', { term: 'Sample 0', ...filters })
  await checkPages('tickets/search', { term: 'Sample 0', ...filters }, ['ticket-0', 'ticket-10'])
  assert.deepEqual(ids(selected.rows), ['ticket-0', 'ticket-10'])
  assert.deepEqual(
    ids(await read('tickets/history', { key: 'id:synthetic-0', ...filters })),
    ids(selected.rows),
  )
  assert.equal(
    (await read('customers/1/history', { ...filters, priorities: ['High'] })).rows.length,
    1,
  )
  for (const bad of [
    { paged: 'yes' },
    { paged: true, expanded: true },
    { paged: true, before: 'invalid' },
    { sort: 'missing' },
    { priorities: ['Low'] },
    { statuses: 'Completed' },
  ]) {
    assert.equal((await fetch(origin + '/api/tickets/search', post(bad))).status, 400)
  }
  await admin.query(
    "UPDATE tickets SET status='New', priority='Normal', date='2026-03-31 18:30:00'",
  )
  await checkPages('tickets/search', { term: 'no-such-customer' }, [])
  await admin.query("UPDATE tickets SET customer='' WHERE customer IN ('synthetic-0','synthetic-1')")
  const key = JSON.stringify(['sample 0', 'mobile', '5550000000'])
  const expected = ids(await read('tickets/history', { key }))
  assert.equal(expected.length, 150)
  await checkPages('tickets/history', { key }, expected)
  await admin.query("UPDATE tickets SET customer=CONCAT('synthetic-', RIGHT(id,1)) WHERE customer=''")
  console.log('PASS customer, ticket and activity orders, filter combinations and cursors')
}

export async function checkBoardOrders(api, headers, revision) {
  const tasks = [
    { id: 1, title: 'Z', priority: 'low', completedAt: '2026-02-01' },
    { id: 2, title: 'A', completedAt: null, priority: 'high', createdAt: '2026-01-02' },
    { id: 3, title: 'A', completedAt: null, priority: 'normal', createdAt: '2026-01-01' },
  ]
  const ordered = {
    '': [1, 2, 3],
    az: [2, 3, 1],
    za: [1, 2, 3],
    status: [2, 3, 1],
    priority: [2, 3, 1],
    latest: [2, 3, 1],
    oldest: [3, 2, 1],
  }
  for (const sort of Object.keys(modules.tasks.sorts)) {
    assert.deepEqual(ids(projectTasks(tasks, { sort })), ordered[sort])
  }
  assert.deepEqual(
    ids(projectTasks(tasks, { statuses: ['Open'], priorities: ['Low', 'Normal'] })),
    [3],
  )
  const query = 'sort=za&priorities=Normal,Low&statuses=Open'
  const results = await api('tc/search?q=task&' + query, { headers })
  const current = await api('tc/state?revision=' + revision + '&' + query, { headers })
  assert.equal(current.board, undefined)
  assert.equal(current.ids.length, 2000)
  assert.equal(current.ids[0], 'task-1999')
  assert.deepEqual(ids(results), current.ids.slice(0, 100))
  assert.deepEqual(await api('tc/search?q=task&statuses=Completed', { headers }), [])
  assert.equal(
    (await api('tc/state?revision=0&sort=latest', { headers })).board.revision,
    revision,
  )
  console.log(
    'PASS task orders, stable ties, missing dates, revision changes and search before cap',
  )
}

export async function checkViews(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (entry) => {
    if (entry.type() === 'error') errors.push(entry.text())
  })
  const calls = []
  page.on('request', (req) => {
    if (/\/(customers|tickets)\/search/.test(req.url())) calls.push(req.url())
  })
  const tickets = page.locator('.panel.results')
  const directory = page.locator('.customer-directory')
  const matches = page.locator('.customer-matches')
  async function widths(name, target) {
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 920 })
      await target.locator('.record-tools, .record-pages').first().waitFor()
      const overflow = await target.evaluate((panel) => {
        const elements = [
          document.documentElement,
          panel,
          (panel.shadowRoot ?? panel).querySelector('.record-tools, .record-pages'),
        ]
        return elements.map((node) => node.scrollWidth - node.clientWidth)
      })
      assert.ok(
        Math.max(...overflow) <= 1,
        name + ' overflow at ' + width + ': ' + overflow,
      )
      if (process.env.RECORD_SCREENSHOTS && [1440, 390].includes(width)) {
        await page.screenshot({ path: '.stage/' + name + width + '.png' })
      }
    }
    await page.setViewportSize({ width: 1440, height: 920 })
  }

  await page.goto(origin + '/#tickets')
  await tickets.locator('article').first().waitFor()
  await page.getByRole('button', { name: 'New Ticket', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('Sample')
  await matches.locator('.customer-match').first().waitFor()
  assert.equal(await matches.locator('.customer-match').count(), 10)
  const firstName = await matches.locator('.customer-match').first().innerText()
  await matches.getByText('Next', { exact: true }).click()
  await matches.getByText('Page 2', { exact: true }).waitFor()
  assert.notEqual(await matches.locator('.customer-match').first().innerText(), firstName)
  await widths('matches', matches)
  await page.locator('dialog.new-ticket').getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('Sample')
  await tickets.getByLabel('Sort By').selectOption('oldest')
  await tickets.getByText('ticket-0', { exact: true }).waitFor()
  await tickets.locator('.record-filter').press('Enter')
  const popup = tickets.locator('.filter-popup')
  const historyFilters = ['Pending', 'Completed', 'High', 'Normal']
  assert.deepEqual(await popup.locator('label').allTextContents(), historyFilters)
  await popup.getByLabel('Completed', { exact: true }).check()
  await popup.getByLabel('Pending', { exact: true }).check()
  await popup.getByLabel('High', { exact: true }).check()
  await tickets.getByText('No matching tickets').waitFor()
  await popup.getByLabel('Normal', { exact: true }).check()
  await popup.getByLabel('High', { exact: true }).uncheck()
  await popup.getByLabel('Completed', { exact: true }).uncheck()
  await popup.getByLabel('Pending', { exact: true }).uncheck()
  await page.keyboard.press('Escape')
  await tickets.getByText('Next', { exact: true }).click()
  await tickets.getByText('ticket-10', { exact: true }).waitFor()
  await tickets.locator('.history-title').scrollIntoViewIfNeeded()
  const reads = calls.length
  await tickets.getByLabel('Grid view').press('Space')
  await tickets.locator('.ticket-rows article').nth(1).waitFor()
  assert.equal(await tickets.locator('.record-pages span').innerText(), 'Page 2')
  assert.equal(await tickets.locator('article').count(), 10)
  assert.equal(await tickets.getByLabel('Sort By').inputValue(), 'oldest')
  assert.equal(await tickets.locator('.record-filter').innerText(), 'Filters (1)')
  assert.equal(
    await page.getByRole('searchbox', { name: 'Search tickets' }).inputValue(),
    'Sample',
  )
  assert.equal(calls.length, reads)
  await chooseTicketAction(page, 'ticket-10', 'View Tickets')
  const history = page.locator('dialog.ticket-history')
  await history.getByLabel('Sort By').selectOption('oldest')
  assert.deepEqual(await history.locator('.filter-popup label').allTextContents(), historyFilters)
  await history.locator('summary').first().filter({ hasText: 'ticket-0' }).waitFor()
  await history.getByText('Next', { exact: true }).click()
  await history.locator('summary').first().filter({ hasText: 'ticket-100' }).waitFor()
  assert.equal(await history.locator('details').count(), 10)
  await widths('history', history)
  await history.getByText('Previous', { exact: true }).click()
  await history.locator('summary strong').first().filter({ hasText: 'ticket-0' }).waitFor()
  await history.getByLabel('Close history').click()
  await tickets.locator('.record-filter').click()
  await popup.getByText('Reset filters').click()
  await page.keyboard.press('Escape')
  await tickets.locator('article').first().waitFor()
  await page.reload()
  await tickets.locator('[title="Grid view"][aria-pressed=true]').waitFor()
  const row = tickets.locator('article').first()
  await row.locator('.priority-badge').waitFor()
  assert.equal(await row.locator('h3').innerText(), 'Sample 9')
  assert.equal(await row.locator('.row-meta strong').innerText(), 'ticket-1499')
  assert.equal(await row.locator('.priority-badge').innerText(), 'Normal priority')
  assert.equal(await row.locator('time').getAttribute('datetime'), '2026-03-31T18:30:00.000Z')
  assert.equal(await row.getByRole('button').count(), 1)
  assert.match(await row.innerText(), /Project/)
  assert.doesNotMatch(await row.innerText(), /Long description|New|Pending|Completed/)
  await widths('tickets', tickets)
  await page.goto(origin + '/#customer-register')
  await directory.locator('[title="List view"][aria-pressed=true]').waitFor()
  const typeFilter = directory.getByLabel('Filter by customer type')
  assert.deepEqual(await typeFilter.locator('option').allTextContents(), ['All', 'Company', 'Individual'])
  await typeFilter.selectOption('Individual')
  await directory.getByText('No matching customers.').waitFor()
  await typeFilter.selectOption('Company')
  await directory.getByText('Customer history (4999)').waitFor()
  await typeFilter.selectOption('')
  await directory.getByLabel('Sort By').selectOption('az')
  await directory.getByText('Sample 0', { exact: true }).waitFor()
  await directory.getByText('Next', { exact: true }).click()
  await directory.locator('article').first().waitFor()
  assert.equal(await directory.getByText('Sample 0', { exact: true }).count(), 0)
  await directory.getByText('Previous', { exact: true }).click()
  await directory.getByText('Sample 0', { exact: true }).waitFor()
  await directory.getByLabel('Grid view').click()
  assert.equal(await directory.locator('.customer-cards article').count(), 10)
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await directory.evaluate((panel) =>
    Promise.all(
      panel
        .getAnimations({ subtree: true })
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished),
    ),
  )
  await widths('customers', directory)
  await directory.getByLabel('Actions for Sample 0', { exact: true }).click()
  assert.equal(await directory.getByRole('menuitem').count(), 4)
  await directory.getByRole('menuitem', { name: 'Delete' }).click()
  const confirmation = page.locator('.delete-customer')
  assert.match(await confirmation.innerText(), /Sample 0 from Customer history/)
  await confirmation.getByText('Cancel', { exact: true }).click()
  await directory.locator('.customer-summary').first().click()
  const activity = page.locator('.customer-view')
  assert.equal(await activity.locator('dt').first().innerText(), 'Customer name')
  await activity.getByLabel('Sort By').selectOption('oldest')
  assert.deepEqual(await activity.locator('.filter-popup label').allTextContents(), historyFilters)
  await activity
    .locator('.customer-activity strong')
    .first()
    .filter({ hasText: 'ticket-0' })
    .waitFor()
  await widths('activity', activity)
  await page.keyboard.press('Escape')
  await page.reload()
  await directory.locator('.customer-cards article').first().waitFor()
  await page.goto(origin + '/#tasks')
  const board = page.locator('[data-tc]')
  await board.getByRole('tab', { name: 'Bulk' }).click()
  await board.getByLabel('Sort By').selectOption('za')
  await board.locator('[data-task=task-1999]').waitFor()
  await board.getByLabel('Grid view').click()
  await board.locator('.task-grid [data-task=task-1999]').waitFor()
  await widths('tasks', board)
  await board.getByRole('searchbox').fill('Task')
  await board.locator('.results button').first().filter({ hasText: 'Task 1999' }).waitFor()
  await board.getByLabel('List view').click()
  assert.equal(await board.getByRole('searchbox').inputValue(), 'Task')
  assert.deepEqual(errors, [])
  await page.context().close()
  console.log(
    'PASS view persistence, keyboard filters, accessible actions and responsive layouts',
  )
}
