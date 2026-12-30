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
    status = IF(id IN ('ticket-0','ticket-10'), 'Completed', 'Pending'),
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
    statuses: ['Completed'],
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
    "UPDATE tickets SET status='Pending', priority='Normal', date='2026-03-31 18:30:00'",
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
      await target.locator('.record-tools').waitFor()
      const overflow = await target.evaluate((panel) => {
        const elements = [
          document.documentElement,
          panel,
          (panel.shadowRoot ?? panel).querySelector('.record-tools'),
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
  assert.equal(await page.locator('.ticket-page .customer-totals').count(), 0)
  await tickets.locator('.history-title h2 span').filter({ hasText: /^1500$/ }).waitFor()
  assert.deepEqual(await tickets.locator('.ticket-columns span').allTextContents(), [
    'Ticket Number', 'Customer', 'Issue', 'Date & time', 'Priority', 'Status', 'Customer approval', 'Actions',
  ])
  // Header text alone cannot catch a swapped approval/status cell or a
  // missing action on a subsequent row. Check all eight columns in order.
  const columns = [
    '.row-meta', '.ticket-person', '.ticket-issue', 'time',
    '.ticket-priority', '.ticket-state', '.row-approval', '.customer-menu',
  ]
  const visibleRows = tickets.locator('.ticket-rows article')
  assert.equal(await visibleRows.count(), 10)
  for (const row of await visibleRows.all()) {
    assert.ok(await row.evaluate((element, selectors) => {
      const cells = [...element.children]
      return cells.length === selectors.length &&
        cells.every((cell, index) => cell.matches(selectors[index]) && cell.getClientRects().length)
    }, columns), 'Ticket cells must match the heading order')
    const id = await row.locator('.row-meta').innerText()
    await row.getByRole('button', { name: 'Actions for ticket ' + id, exact: true }).waitFor()
  }
  assert.equal(await tickets.locator('.row-approval-value').first().innerText(), 'Not approved')
  await widths('ticket-list', tickets)
  await page.getByRole('searchbox', { name: 'Search ticket history' }).fill('Sample')
  await tickets.locator('article').first().waitFor()
  const filterToggle = page.getByRole('button', { name: 'Filter tickets', exact: true })
  await filterToggle.click()
  const quick = page.locator('#ticket-search-filters')
  await quick.getByLabel('Priority').selectOption('High')
  await tickets.getByText('No matching tickets').waitFor()
  await quick.getByLabel('Priority').selectOption('Normal')
  await quick.getByLabel('Request type').selectOption('Project')
  await quick.getByLabel('Month').fill('2025-01')
  await tickets.getByText('No matching tickets').waitFor()
  const ticketDate = await page.evaluate(() => {
    const date = new Date('2026-03-31T18:30:00Z')
    return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  })
  await quick.getByLabel('Date').fill(ticketDate)
  assert.equal(await quick.getByLabel('Month').inputValue(), '')
  await tickets.getByText('1–10 of 1500 tickets').waitFor()
  await quick.getByText('Reset filters').click()
  await filterToggle.click()
  assert.equal(await page.getByRole('searchbox', { name: 'Search ticket history' }).inputValue(), 'Sample')
  assert.equal(await matches.count(), 0)
  await page.locator('.ticket-search-bar .primary').click()
  const draft = page.locator('dialog.new-ticket')
  await draft.getByLabel('Ticket Number').fill('preserved-job')
  await draft.getByRole('searchbox', { name: 'Search customers' }).fill('Sample')
  await matches.getByLabel('Sort By').selectOption({ label: 'Oldest first' })
  await matches.getByText('Sample 0', { exact: true }).waitFor()
  await matches.getByLabel('Select customer Sample 0', { exact: true }).waitFor()
  await matches.getByText('Next', { exact: true }).click()
  await matches.getByText('Sample 10', { exact: true }).waitFor()
  await matches.getByLabel('Grid view').click()
  assert.equal(await matches.locator('.customer-cards article').count(), 10)
  await widths('matches', matches)
  await matches.getByLabel('List view').click()
  await matches.getByLabel('Select customer Sample 10', { exact: true }).click()
  assert.equal(await draft.getByLabel('Customer name').inputValue(), 'Sample 10')
  assert.equal(await draft.getByLabel('Contact number').inputValue(), '5550000010')
  assert.equal(await draft.getByLabel('Ticket Number').inputValue(), 'preserved-job')
  await draft.getByText('Clear customer').click()
  assert.equal(await draft.getByLabel('Customer name').inputValue(), '')
  page.once('dialog', prompt => prompt.dismiss())
  await draft.getByText('Cancel', { exact: true }).click()
  assert.equal(await draft.getByLabel('Ticket Number').inputValue(), 'preserved-job')
  page.once('dialog', prompt => prompt.accept())
  await draft.getByText('Cancel', { exact: true }).click()
  await draft.waitFor({ state: 'detached' })
  await tickets.locator('.sort-by').click()
  const sortMenu = tickets.locator('.choice-popup:popover-open')
  await sortMenu.getByRole('button', { name: 'Oldest first', exact: true }).click()
  await sortMenu.waitFor({ state: 'hidden' })
  assert.equal(await tickets.getByLabel('Sort By').inputValue(), 'oldest')
  await tickets.getByText('ticket-0', { exact: true }).waitFor()
  await tickets.locator('.record-filter').press('Enter')
  const popup = tickets.locator('.filter-popup')
  const historyFilters = ['Pending', 'Completed', 'High', 'Normal']
  assert.deepEqual(await popup.locator('label').allTextContents(), [...historyFilters, 'Approved', 'Not approved'])
  await popup.getByLabel('Approved', { exact: true }).check()
  await tickets.getByText('No matching tickets').waitFor()
  await popup.getByLabel('Approved', { exact: true }).uncheck()
  await tickets.getByText('1–10 of 1500 tickets').waitFor()
  await popup.getByLabel('Completed', { exact: true }).check()
  await popup.getByLabel('Pending', { exact: true }).check()
  await popup.getByLabel('High', { exact: true }).check()
  await tickets.getByText('No matching tickets').waitFor()
  await popup.getByLabel('Normal', { exact: true }).check()
  await popup.getByLabel('High', { exact: true }).uncheck()
  await popup.getByLabel('Completed', { exact: true }).uncheck()
  await popup.getByLabel('Pending', { exact: true }).uncheck()
  await page.keyboard.press('Escape')
  await tickets.getByLabel('Next', { exact: true }).click()
  await tickets.getByText('ticket-10', { exact: true }).waitFor()
  await tickets.locator('.history-title').scrollIntoViewIfNeeded()
  const reads = calls.length
  await tickets.getByLabel('Grid view').press('Space')
  await tickets.locator('.ticket-rows article').nth(1).waitFor()
  assert.equal(await tickets.locator('[aria-current=page]').innerText(), '2')
  assert.equal(await tickets.locator('article').count(), 10)
  assert.equal(await tickets.getByLabel('Sort By').inputValue(), 'oldest')
  assert.equal(await tickets.locator('.record-filter .filter-count').innerText(), '1')
  assert.equal(
    await page.getByRole('searchbox', { name: 'Search ticket history' }).inputValue(),
    'Sample',
  )
  assert.equal(calls.length, reads)
  await chooseTicketAction(page, 'ticket-10', 'View Tickets')
  const history = page.locator('dialog.ticket-history')
  await history.getByLabel('Sort By').selectOption('oldest')
  assert.deepEqual(await history.locator('.filter-popup label').allTextContents(), historyFilters)
  await history.locator('summary').first().filter({ hasText: 'ticket-0' }).waitFor()
  await history.getByLabel('Next', { exact: true }).click()
  await history.locator('summary').first().filter({ hasText: 'ticket-30' }).waitFor()
  assert.equal(await history.locator('details').count(), 3)
  await widths('history', history)
  await history.getByLabel('Previous', { exact: true }).click()
  await history.locator('summary b').first().filter({ hasText: 'ticket-0' }).waitFor()
  await history.getByLabel('Close history').click()
  await tickets.locator('.record-filter').click()
  await popup.getByText('Reset filters').click()
  await page.keyboard.press('Escape')
  await tickets.locator('article').first().waitFor()
  await page.reload()
  await tickets.locator('[title="Grid view"][aria-pressed=true]').waitFor()
  const row = tickets.locator('article').first()
  await row.locator('.ticket-priority[data-priority="Normal"]').waitFor()
  assert.equal(await row.locator('h3').innerText(), 'Sample 9')
  assert.equal(await row.locator('.row-meta').innerText(), 'ticket-1499')
  assert.equal(await row.locator('.ticket-priority').innerText(), 'Normal')
  assert.equal(await row.locator('time').getAttribute('datetime'), '2026-03-31T18:30:00.000Z')
  assert.equal(await row.getByRole('button').count(), 1)
  assert.doesNotMatch(await row.innerText(), /Project|Long description/)
  assert.equal(await row.locator('.ticket-issue').innerText(), 'Test')
  assert.equal(await row.locator('.ticket-state').innerText(), 'Pending')
  assert.equal(await row.locator('.row-approval-value').innerText(), 'Not approved')
  await widths('tickets', tickets)
  await page.goto(origin + '/#customer-register')
  await directory.locator('[title="List view"][aria-pressed=true]').waitFor()
  const typeFilter = directory.getByLabel('Filter by customer type')
  assert.deepEqual(await typeFilter.locator('option').allTextContents(), ['All types', 'Company', 'Individual'])
  await directory.getByText('1–10 of 4999 customers').waitFor()
  assert.equal(await directory.locator('article').count(), 10)
  assert.equal(await page.locator('.customer-page .customer-totals').count(), 0)
  await directory.getByLabel('Page 500', { exact: true }).click()
  await directory.getByText('4991–4999 of 4999 customers').waitFor()
  await directory.locator('article').first().waitFor()
  assert.equal(await directory.locator('article').count(), 9)
  await typeFilter.selectOption('Individual')
  await directory.getByText('No matching customers.').waitFor()
  await typeFilter.selectOption('Company')
  await directory.getByText('1–10 of 4999 customers').waitFor()
  await typeFilter.selectOption('')
  await directory.getByLabel('Sort By').selectOption('az')
  await directory.getByText('Sample 0', { exact: true }).waitFor()
  await directory.getByLabel('Next', { exact: true }).click()
  await directory.locator('article').first().waitFor()
  assert.equal(await directory.getByText('Sample 0', { exact: true }).count(), 0)
  await directory.getByLabel('Previous', { exact: true }).click()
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
  const actionsTrigger = directory.getByLabel('Actions for Sample 0', { exact: true })
  const previousViewport = page.viewportSize()
  await page.setViewportSize({ width: 568, height: 320 })
  await actionsTrigger.evaluate(button => button.scrollIntoView({ block: 'center' }))
  await actionsTrigger.press('ArrowUp')
  const actionPanel = directory.getByRole('menu')
  await actionPanel.waitFor()
  assert.ok(await actionPanel.evaluate(panel => {
    const bounds = panel.getBoundingClientRect()
    const item = panel.lastElementChild
    const last = item.getBoundingClientRect()
    return bounds.top >= 0 && bounds.bottom <= innerHeight &&
      document.activeElement === item && last.top >= bounds.top && last.bottom <= bounds.bottom
  }), 'The last row action must be visible and focused in landscape')
  await page.keyboard.press('Escape')
  await page.setViewportSize(previousViewport)
  await actionsTrigger.click()
  assert.equal(await directory.getByRole('menuitem').count(), 4)
  await directory.getByRole('menuitem', { name: 'Delete' }).click()
  const confirmation = page.locator('.delete-customer')
  await confirmation.getByRole('button', { name: 'Archive customer' }).waitFor()
  assert.match(await confirmation.innerText(), /Archive Sample 0/)
  assert.match(await confirmation.innerText(), /Existing tickets and documents are kept/)
  await confirmation.getByText('Cancel', { exact: true }).click()
  await directory.locator('.customer-summary').first().click()
  const activity = page.locator('.customer-view')
  assert.equal(await activity.locator('.history-identity h3').innerText(), 'Sample 0')
  assert.equal(await activity.locator('dt').first().innerText(), 'Contact person')
  await activity.getByLabel('Sort By').selectOption('oldest')
  assert.deepEqual(await activity.locator('.filter-popup label').allTextContents(), historyFilters)
  await activity
    .locator('.customer-activity tbody th')
    .first()
    .filter({ hasText: 'ticket-0' })
    .waitFor()
  await widths('activity', activity)
  for (const width of [320, 1920]) {
    await page.setViewportSize({ width, height: 920 })
    for (const selector of ['.record-filter', '.record-sort']) {
      await activity.locator(selector).click()
      const menu = activity.locator('.record-menu:popover-open')
      await menu.waitFor()
      const inside = await menu.evaluate(async (panel) => {
        await new Promise(requestAnimationFrame)
        const dialog = panel.closest('dialog').getBoundingClientRect()
        const box = panel.getBoundingClientRect()
        return box.left >= dialog.left && box.right <= dialog.right &&
          box.top >= dialog.top && box.bottom <= dialog.bottom &&
          panel.scrollWidth <= panel.clientWidth + 1
      })
      assert.ok(inside, selector + ' escaped customer history at ' + width)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
    }
  }
  await page.setViewportSize({ width: 1440, height: 920 })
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
