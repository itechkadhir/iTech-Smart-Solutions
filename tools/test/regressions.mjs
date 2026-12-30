import { reviewOf } from '../../backend/signing/approvalReview.js'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  if ((await admin.query('SELECT DATABASE() db'))[0][0].db !== 'synthetic')
    throw Error('wrong database')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve((url) =>
    host.team(hostPool, { pool: featurePool, port: new URL(url).port }),
  )
  await admin.query(
    "INSERT INTO customers (customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Sample One','Contact','9999999999','','test@example.test','Address')",
  )
  const ticketNumber = 'iTSS2026-2027/0074SE'
  const rows = Array.from({ length: 150 }, (_, i) => [
    i === 74 ? ticketNumber : 'ID' + i,
    'C1',
    'Sample One',
    'Contact',
    '9999999999',
    'test@example.test',
    'Address',
    'IT',
    'Normal',
    'Project',
    '',
    '',
    '',
    'Maintenance ' + i,
    '2026-03-31 18:30:00',
    '2026-03-31 18:30:00.' + String(i).padStart(6, '0'),
  ])
  await admin.query(
    'INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,createdAt) VALUES ?',
    [rows],
  )

  const api = async (path, method = 'GET', body, version, expected = 200) => {
    const result = await fetch(origin + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(version && { 'X-Record-Version': version }) },
      body: JSON.stringify(body),
    })
    const response = result.status === 204 ? null : await result.json()
    assert.equal(result.status, expected, method + ' ' + path + ' ' + response?.error)
    return response
  }
  const job = 'tickets/ID149'
  const old = await api(job)
  assert.equal(old.status, 'Pending')
  const data = {
    ...old,
    date: '2026-03-31T18:30:00.000Z',
    advanceAmount: '',
    approximateServiceCharge: '',
    products: [],
  }
  const status = await api(job, 'PATCH', { status: 'Completed' }, old.editVersion)
  assert.equal(status.editVersion, (await api(job)).editVersion)
  await api(job, 'PUT', data, old.editVersion, 409)
  await api(job, 'DELETE', {}, old.editVersion, 409)
  await api(job, 'PATCH', { status: 'Pending' }, old.editVersion, 409)
  await api(job, 'PUT', { ...data, status: 'Pending', issue: 'New issue' }, status.editVersion)
  assert.equal((await api(job)).issue, 'New issue')
  assert.equal((await api(job)).status, 'Completed')
  const register = await api('customers/search', 'POST', {
    history: true,
    register: true,
    batch: 1,
    term: '',
  })
  const cust = register.rows[0]
  const change = {
    name: 'Sample One',
    address: 'New address',
    email: 'test@example.test',
    contact: 'Contact',
    mobile: '9999999999',
    type: 'Company',
    gst: '',
  }
  await api('customers/1', 'PUT', change, cust.editVersion)
  await api('customers/1', 'PUT', { ...change, address: 'Other' }, cust.editVersion, 409)
  await api('customers/1', 'DELETE', { deleteHistory: true }, cust.editVersion, 409)
  const item = {
    name: 'Test product 15',
    displayOrder: 0,
    active: true,
    hsnCode: '1234',
    description: '',
  }
  const { id } = await api('products', 'POST', item, null, 201)
  const path = 'products/' + id
  const readProduct = async () =>
    (await api('products/search', 'POST', { term: 'test product 15', descending: false, batch: 1 }))
      .rows[0]
  const product = await readProduct()
  await api(path, 'PUT', { ...item, description: 'Updated' }, product.editVersion)
  await api(path, 'PUT', item, product.editVersion, 409)
  await api(path, 'DELETE', {}, product.editVersion, 409)
  await api(path, 'DELETE', {}, (await readProduct()).editVersion, 204)
  assert.equal((await api('products', 'POST', { ...item, hsnCode: '' }, null, 201)).id, id)
  assert.equal((await readProduct()).classificationCode, null)
  console.log('PASS stale edits, status, deletes and blank HSN on restore')
  for (const [url, params, count] of [
    ['customers/1/history', {}, 5],
    ['tickets/history', { key: 'id:C1' }, 3],
    ['tickets/search', { term: '' }, 60],
  ]) {
    const first = await api(url, 'POST', { ...params, batch: 1 })
    const last = await api(url, 'POST', { ...params, batch: Math.ceil(150 / count) })
    assert.equal(first.total, 150)
    assert.equal(first.rows.length, count)
    assert.equal(last.rows.length, 150 % count || count)
    assert.equal(last.total, 150)
    assert.notDeepEqual(last.rows, first.rows)
  }
  console.log('PASS numbered history pages and totals for 150 records')
  const search = (term, filters = {}) => api('tickets/search', 'POST', { term, ...filters })
  // Only the disposable database has its schema changed for this compatibility check.
  await admin.query("ALTER TABLE tickets MODIFY status ENUM('New','Pending','Completed') NOT NULL DEFAULT 'New'")
  await admin.query("UPDATE tickets SET status='New' WHERE id='ID148'")
  assert.equal((await api('tickets/ID148')).status, 'Pending')
  const dashboard = await api('tickets?view=dashboard&recent=4&zone=UTC')
  assert.equal(dashboard.recent.find(row => row.id === 'ID148').status, 'Pending')
  assert.equal(dashboard.summary.find(row => row.status === 'Pending').weight, 149)
  assert.equal((await search('', { groupStatus: 'Pending' })).total, 149)
  assert.equal((await search('', { groupStatus: 'Completed' })).total, 1)
  assert.equal((await search('', { status: 'Pending' })).total, 149)
  for (const [url, params] of [
    ['customers/1/history', {}], ['tickets/history', { key: 'id:C1' }], ['tickets/search', {}],
  ]) {
    const result = await api(url, 'POST', { ...params, statuses: ['Pending'], sort: 'status', batch: 1 })
    assert.equal(result.total, 149)
    assert.ok(result.rows.every(row => row.status === 'Pending'))
    assert.equal(result.rows[0].id ?? result.rows[0].reference, 'ID148')
  }
  assert.equal((await admin.query("SELECT status FROM tickets WHERE id='ID148'"))[0][0].status, 'New')
  console.log('PASS legacy tickets count, sort and filter as Pending without changing stored records')
  assert.deepEqual((await search('  ITSS2026-2027/0074se  ')).rows.map(row => row.id), [ticketNumber])
  assert.deepEqual(await search('/0074', { expanded: true }), [ticketNumber])
  assert.deepEqual(await search('id149', { expanded: true }), ['ID149'])
  assert.equal((await search('0074se', { status: 'Completed' })).total, 0)
  assert.equal((await search('Sample One')).total, 150)
  assert.equal((await api('customers/search', 'POST', { term: ticketNumber })).total, 0)
  console.log('PASS full, partial and legacy ticket numbers, filters and separate customer search')
  const version = (await api(job)).editVersion
  const writes = await Promise.all(
    ['A', 'B'].map((issue) =>
      fetch(origin + '/api/' + job, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Record-Version': version },
        body: JSON.stringify({ ...data, issue }),
      }),
    ),
  )
  assert.deepEqual(writes.map((result) => result.status).sort(), [200, 409])
  console.log('PASS concurrent edits accept one writer')

  await admin.query("UPDATE tickets SET requestType='Warranty'")
  // Alternate signed and unsigned records across the 60-ticket batch boundary.
  const [signedTickets] = await admin.query('SELECT * FROM tickets WHERE MOD(MICROSECOND(createdAt), 2) = 1')
  await admin.query(`INSERT INTO ticket_approvals
    (ticketId, strokes, signedAt, expiresAt, signer, reviewHash) VALUES ?`,
    [signedTickets.map(ticket => [
      ticket.id, '[[[1,1],[2,2]]]', ticket.createdAt, ticket.createdAt, ticket.contact, reviewOf(ticket, []).hash,
    ])])
  const approved = { approvals: ['Approved'], includeApproval: true }
  const unsigned = { approvals: ['Not approved'], includeApproval: true }
  for (const [params, state] of [[approved, 'approved'], [unsigned, 'not-approved']]) {
    const last = await search('', { ...params, batch: 2, sort: 'oldest' })
    assert.equal(last.total, 75)
    assert.equal(last.rows.length, 15)
    assert.ok(last.rows.every(row => row.customerApproval === state))
    const keys = await search('', { ...params, sort: 'oldest', expanded: true })
    assert.deepEqual(keys.slice(60), last.rows.map(row => row.id))
    // Compare every cursor page with the seeded records, independently of
    // both the filtered count and the server's expanded key list.
    const expected = rows.filter((_, i) => i % 2 === Number(state === 'approved')).map(row => row[0])
    assert.deepEqual(keys, expected)
    let before = null
    for (let offset = 0; offset < expected.length; offset += 10) {
      const page = await search('', { ...params, sort: 'oldest', paged: true, before })
      if (offset === 0) assert.equal(page.total, expected.length)
      assert.deepEqual(page.rows.map(row => row.id), expected.slice(offset, offset + 10))
      assert.ok(page.rows.every(row => row.customerApproval === state))
      assert.doesNotMatch(JSON.stringify(page.rows), /strokes|tokenHash|creationSignature|originalAcknowledgement/i)
      before = page.next
      if (offset + 10 < expected.length) assert.ok(before)
      else assert.equal(before, null)
    }
  }
  assert.equal((await search('ID149', { ...approved, priorities: ['Normal'], statuses: ['Completed'] })).total, 1)
  assert.equal((await search('ID149', unsigned)).total, 0)
  await api('tickets/search', 'POST', { approvals: ['Invalid'] }, null, 400)
  console.log('PASS approval filters, totals, ordering, numbered batches, cursor and combined filters')
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const calls = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/tickets/search')) calls.push(request.postDataJSON().batch)
    })
    await page.goto(origin + '/#tickets')
    await page.locator('.ticket-rows article').first().waitFor()
    await page.getByRole('button', { name: 'Filter tickets' }).click()
    const loaded = page.waitForResponse((response) => response.url().endsWith('/api/tickets/search'))
    await page
      .locator('#ticket-search-filters')
      .getByLabel('Request type')
      .selectOption({ label: 'Service' })
    await loaded
    const jump = page.getByLabel('Page 15', { exact: true })
    await jump.click()
    await page.getByLabel('Actions for ticket ID0', { exact: true }).waitFor()
    assert.deepEqual(calls, [1, 1, 15])
    await page.goto(origin + '/#dashboard')
    await page.locator('.ticket-rows article').first().waitFor({ state: 'hidden' })
    const returned = page.waitForResponse((response) => response.url().endsWith('/api/tickets/search'))
    await page.goto(origin + '/#tickets')
    await returned
    await page.getByLabel('Actions for ticket ID0', { exact: true }).waitFor()
    assert.deepEqual(calls, [1, 1, 15, 15])
    console.log('PASS one search each for page 15 and return from Dashboard')
    const historySearch = page.getByRole('searchbox', { name: 'Search ticket history' })
    const historyRows = page.locator('.ticket-rows')
    await historySearch.fill('0074se')
    await historyRows.getByLabel('Actions for ticket ' + ticketNumber, { exact: true }).waitFor()
    assert.equal(await historyRows.locator('article').count(), 1)
    assert.deepEqual(calls.slice(4), [1])
    await historySearch.clear()
    await historyRows.getByLabel('Actions for ticket ID149', { exact: true }).waitFor()
    console.log('PASS ticket number search resets pagination and clearing restores the filtered list')
    const popup = page.locator('.ticket-register .filter-popup')
    const selectApproval = async label => {
      await popup.getByText(label, { exact: true }).click()
    }
    await page.locator('.ticket-register .record-filter').click()
    await popup.getByRole('group', { name: 'Customer approval' }).waitFor()
    await selectApproval('Approved')
    await page.getByText('1–10 of 75 tickets', { exact: true }).waitFor()
    assert.deepEqual(await historyRows.locator('.row-approval-value').allTextContents(), Array(10).fill('Approved'))
    const approvedIds = await historyRows.locator('article .row-meta').allTextContents()
    await page.keyboard.press('Escape')
    await page.getByLabel('Grid view', { exact: true }).click()
    assert.equal(await historyRows.locator('.ticket-columns').count(), 0)
    assert.deepEqual(await historyRows.locator('article .row-meta').allTextContents(), approvedIds)
    assert.deepEqual(await historyRows.locator('.row-approval-value').allTextContents(), Array(10).fill('Approved'))
    await page.getByLabel('Page 8', { exact: true }).click()
    await page.getByText('71–75 of 75 tickets', { exact: true }).waitFor()
    await historyRows.locator('.row-approval-value').nth(4).waitFor()
    assert.deepEqual(await historyRows.locator('.row-approval-value').allTextContents(), Array(5).fill('Approved'))
    await page.setViewportSize({ width: 360, height: 640 })
    await page.locator('.ticket-register .record-filter').click()
    await selectApproval('Not approved')
    await page.getByText('1–10 of 150 tickets', { exact: true }).waitFor()
    await selectApproval('Approved')
    await page.getByText('1–10 of 75 tickets', { exact: true }).waitFor()
    assert.deepEqual(await historyRows.locator('.row-approval-value').allTextContents(), Array(10).fill('Not approved'))
    assert.ok(await popup.evaluate(el => {
      const box = el.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth + 1
    }))
    await popup.getByText('Reset filters').click()
    await page.getByText('1–10 of 150 tickets', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByLabel('List view', { exact: true }).click()
    await historyRows.locator('.ticket-columns').waitFor()
    const reset = await historyRows.locator('.row-approval-value').allTextContents()
    assert.equal(reset.filter(label => label === 'Approved').length, 5)
    assert.equal(reset.filter(label => label === 'Not approved').length, 5)
    console.log('PASS approval filter list, grid, mobile menu, both selections, last page and reset')
    await page.getByRole('button', { name: 'New Ticket' }).click()
    const jobNumber = page.getByLabel('Ticket Number', { exact: true })
    await jobNumber.fill('Keep-draft')
    page.once('dialog', prompt => prompt.dismiss())
    await page.goBack()
    assert.equal(await jobNumber.inputValue(), 'Keep-draft')
    assert.equal(new URL(page.url()).hash, '#new-ticket')
    page.once('dialog', prompt => prompt.accept())
    await page.keyboard.press('Escape')
    await jobNumber.waitFor({ state: 'detached' })
    console.log('PASS decline browser Back and confirm Escape on a dirty draft')
  } finally {
    await browser.close()
  }
})
