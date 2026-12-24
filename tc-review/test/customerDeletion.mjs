import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { grantTeamTables, stage } from './stage.mjs'

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve(url =>
    host.team(hostPool, { pool: featurePool, port: new URL(url).port }),
  )
  const api = (path, method = 'GET', body, version) => fetch(origin + '/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(version && { 'X-Record-Version': version }),
    },
    body: JSON.stringify(body),
  })
  const snapshot = async serial => {
    const response = await api('customers/' + serial + '/deletion')
    assert.equal(response.status, 200)
    return (await response.json()).deleteVersion
  }
  const remove = (serial, version) =>
    api('customers/' + serial, 'DELETE', { deleteHistory: true }, version)
  const count = async table => (await admin.query('SELECT COUNT(*) AS n FROM ??', [table]))[0][0].n
  const customers = [
    { customer: 'ABC', name: 'Sample', mobile: '111', email: 'one@example.test' },
    { customer: 'abc', name: 'Sample', mobile: '222', email: 'two@example.test' },
    { customer: 'OLD', name: 'Previous client' },
  ]
  assert.equal((await api('customers/import', 'POST', { customers })).status, 200)
  const hide = await api('customers/2/history', 'PATCH', { hiddenFromHistory: true })
  assert.equal(hide.status, 200)

  const tickets = [
    ...Array.from({ length: 12 }, (_, n) => ['job-' + n, 'ABC', 'Before edit']),
    ['key', '', 'Before edit', '', '', 'id:ABC'],
    ['phone', '', 'SAMPLE', '111'],
    ['email', '', 'sample', '', 'ONE@example.test'],
    ['ambiguous', '', 'Sample', '111', 'two@example.test'],
    ['name-only', '', 'Sample'],
    ['phone-only', '', 'Different name', '111'],
    ['other-id', 'abc', 'Sample', '111'],
    ['other-key', '', 'Sample', '111', '', 'id:abc'],
    ['old-client', 'OLD', 'Previous client'],
  ]
  await admin.query(
    `INSERT INTO tickets
       (id, customer, name, contact, mobile, email, address, department, priority,
        requestType, product, brand, model, issue, date, status, feedback, historyKey)
     VALUES ?`,
    [tickets.map(([id, customer, name, mobile = '', email = '', key = null], i) => [
      id, customer, name, '', mobile, email, '', 'IT', 'Normal', 'Project', '', '', '',
      'Test issue', '2026-01-02 10:00:00', ['New', 'Pending', 'Completed'][i % 3], 'Test', key,
    ])],
  )
  for (const id of ['job-0', 'other-id']) {
    await admin.query('INSERT INTO service_reports (ticketId, details) VALUES (?, ?)',
      [id, '{"rating":5}'])
    await admin.query(
      `INSERT INTO ticket_signatures
         (ticketId, strokes, signedAt, consentVersion, customerHash, summaryHash)
       VALUES (?, '[]', NOW(), 1, ?, ?)`, [id, Buffer.alloc(32), Buffer.alloc(32)],
    )
    const [line] = await admin.query(
      `INSERT INTO ticket_products
         (ticketId, lineNo, categoryName, product, brand, model, problem)
       VALUES (?, 1, '', 'Fixture', '', '', '')`, [id],
    )
    await admin.query('INSERT INTO ticket_product_serials VALUES (?, 1, ?)', [line.insertId, id])
  }
  assert.equal((await api('customers/3', 'DELETE', {})).status, 204)
  assert.equal(await count('tickets'), tickets.length)
  const children = ['service_reports', 'ticket_signatures', 'ticket_products', 'ticket_product_serials']
  // Fail the final customer delete after ticket removal to verify full rollback.
  await admin.query(`CREATE TABLE guard_customer (
    serial INT UNSIGNED PRIMARY KEY, FOREIGN KEY (serial) REFERENCES customers(serial)
  ) ENGINE=InnoDB`)
  await admin.query('INSERT INTO guard_customer VALUES (1)')
  assert.equal((await remove(1)).status, 428)
  const beforeReport = await snapshot(1)
  await admin.query("UPDATE service_reports SET details = ? WHERE ticketId = 'job-0'", ['{"rating":4}'])
  assert.equal((await remove(1, beforeReport)).status, 409)
  const beforeApproval = await snapshot(1)
  await admin.query(
    `INSERT INTO ticket_signatures
       (ticketId, strokes, signedAt, consentVersion, customerHash, summaryHash)
     VALUES ('job-1', '[]', NOW(), 1, ?, ?)`, [Buffer.alloc(32), Buffer.alloc(32)],
  )
  assert.equal((await remove(1, beforeApproval)).status, 409)
  assert.equal(await count('ticket_signatures'), 3)
  await admin.query("DELETE FROM ticket_signatures WHERE ticketId = 'job-1'")
  const beforeLink = await snapshot(1)
  await admin.query(
    `INSERT INTO report_email_links
       (ticketId, tokenHash, reportVersion, ticketGeneration, reviewHash, deadline)
     VALUES ('job-0', ?, ?, ?, ?, ?)`,
    [Buffer.alloc(32), 'a'.repeat(64), 'b'.repeat(64), Buffer.alloc(32), Date.now() + 60000],
  )
  assert.equal((await remove(1, beforeLink)).status, 409)
  assert.equal(await count('report_email_links'), 1)
  console.log('PASS missing confirmation, updated report, late ticket approval and new report link are protected')

  const blocked = await remove(1, await snapshot(1))
  assert.equal(blocked.status, 409)
  const conflict = await blocked.json()
  assert.equal(conflict.code, 'linked')
  assert.equal(conflict.requestId, blocked.headers.get('X-Request-ID'))
  assert.equal(await count('customers'), 2)
  assert.equal(await count('tickets'), tickets.length)
  for (const table of children) assert.equal(await count(table), 2)
  await admin.query('DELETE FROM guard_customer WHERE serial = 1')
  console.log('PASS old-client safety, Disable and transaction rollback with ticket children')

  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#tickets')
    const results = page.locator('.results')
    await results.getByText('21 tickets', { exact: true }).waitFor()
    await results.getByText('Next', { exact: true }).click()
    await results.getByText('Page 2', { exact: true }).waitFor()
    await page.locator('#sidebar a[href="#customer-register"]').click()
    const confirm = page.locator('dialog.delete-customer')
    async function staleConfirmation(change) {
      await page.getByLabel('Actions for Sample', { exact: true }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await confirm.getByText(/tickets, service reports, signatures/).waitFor()
      await change()
      const response = page.waitForResponse(r => r.request().method() === 'DELETE')
      await confirm.getByRole('button', { name: 'Delete customer', exact: true }).click()
      assert.equal((await response).status(), 409)
      await confirm.getByRole('alert').waitFor()
      assert.ok(await confirm.getByRole('button', { name: 'Delete customer', exact: true }).isDisabled())
      await confirm.getByRole('button', { name: 'Cancel' }).click()
      assert.equal(await count('customers'), 2)
      assert.equal(await count('tickets'), tickets.length + 1)
    }
    await staleConfirmation(async () => {
      const response = await api('tickets', 'POST', {
        id: 'later', customer: 'ABC', name: 'Sample', requestType: 'Project',
      })
      assert.equal(response.status, 201)
    })
    await staleConfirmation(async () => {
      await admin.query("UPDATE customers SET name = 'Renamed' WHERE serial = 1")
    })
    await page.getByLabel('Actions for Renamed', { exact: true }).waitFor()
    await admin.query("UPDATE customers SET name = 'Sample' WHERE serial = 1")
    await page.getByLabel('Actions for Renamed', { exact: true }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await confirm.getByRole('alert').waitFor()
    assert.ok(await confirm.getByRole('button', { name: 'Delete customer', exact: true }).isDisabled())
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await page.getByLabel('Actions for Sample', { exact: true }).waitFor()
    await admin.query("DELETE FROM tickets WHERE id = 'later'")
    console.log('PASS stale confirmations protect a new ticket and a separate customer rename')

    for (const action of ['Cancel', 'Delete customer']) {
      await page.getByLabel('Actions for Sample', { exact: true }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await confirm.getByText(/tickets, service reports, signatures/).waitFor()
      await confirm.getByRole('button', { name: action, exact: true }).click()
      await confirm.waitFor({ state: 'detached' })
      if (action === 'Cancel') assert.equal(await count('tickets'), tickets.length)
    }
    await page.getByText('Customer deleted.', { exact: true }).waitFor()
    await page.locator('#sidebar a[href="#tickets"]').click()
    await results.getByText('6 tickets', { exact: true }).waitFor()
    assert.equal(await results.locator('article').count(), 6)
    console.log('PASS confirmation, cancel, delete and refresh after navigating from page 2')

    const picked = { customer: 'PICKED', name: 'Prefilled customer' }
    assert.equal((await api('customers/import', 'POST', { customers: [picked] })).status, 200)
    const [[pickedRow]] = await admin.query("SELECT serial FROM customers WHERE customer = 'PICKED'")
    await page.getByRole('button', { name: 'New Ticket', exact: true }).click()
    await page.getByLabel('Search customers', { exact: true }).fill(picked.name)
    await page.getByRole('button', { name: 'Select ' + picked.name }).click()
    const draft = page.locator('dialog.new-ticket')
    await draft.getByLabel('Job number').fill('TEST-LATE')
    await draft.getByLabel('Project', { exact: true }).check()
    assert.equal((await remove(pickedRow.serial, await snapshot(pickedRow.serial))).status, 204)
    const submit = draft.getByRole('button', { name: 'Create ticket', exact: true })
    const created = () => page.waitForResponse(r =>
      r.request().method() === 'POST' && r.url() === origin + '/api/tickets')
    const rejected = created()
    page.once('dialog', dialog => dialog.accept())
    await submit.click()
    const stale = await rejected
    assert.equal(stale.status(), 409)
    assert.ok(stale.request().postDataJSON().customerVersion)
    assert.equal((await api('tickets/TEST-LATE')).status, 404)
    assert.ok(await draft.isVisible())
    console.log('PASS prefilled draft cannot create a ticket after the customer is deleted')

    page.once('dialog', dialog => dialog.accept())
    await draft.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.locator('.ticket-search-bar .secondary').click()
    await draft.getByLabel('Customer name').fill('Retry fixture')
    await draft.getByLabel('Project', { exact: true }).check()
    let first
    await page.route('**/api/tickets', async route => {
      const response = await route.fetch()
      first = { status: response.status(), job: await response.json() }
      await route.abort('failed')
    }, { times: 1 })
    const warning = page.waitForEvent('dialog')
    await Promise.all([submit.click(), warning.then(dialog => dialog.accept())])
    assert.match((await warning).message(), /history/)
    assert.equal(first.status, 201)
    const retried = created()
    await submit.click()
    await draft.waitFor({ state: 'hidden' })
    assert.equal((await retried).status(), 200)
    const saved = await (await retried).json()
    assert.equal(saved.id, first.job.id)
    assert.equal(await count('tickets'), 7)
    assert.equal((await api('tickets/' + saved.id, 'DELETE', {}, saved.editVersion)).status, 204)
    console.log('PASS retry after lost creation response closes the draft with exactly one job')
  } finally {
    await browser.close()
  }

  const [remaining] = await admin.query('SELECT id FROM tickets ORDER BY id')
  assert.deepEqual(remaining.map(row => row.id), [
    'ambiguous', 'name-only', 'old-client', 'other-id', 'other-key', 'phone-only',
  ])
  assert.equal((await remove(1)).status, 404)
  assert.equal(await count('customers'), 2)
  const [[retryProfile]] = await admin.query("SELECT COUNT(*) AS n FROM customers WHERE name = 'Retry fixture'")
  assert.equal(retryProfile.n, 1)
  assert.equal((await api('tickets/other-id/report')).status, 200)
  const [others] = await admin.query('SELECT ticketId FROM ticket_signatures')
  assert.deepEqual(others.map(row => row.ticketId), ['other-id'])
  const [serials] = await admin.query('SELECT serialNumber FROM ticket_product_serials')
  assert.deepEqual(serials.map(row => row.serialNumber), ['other-id'])
  for (const table of children) assert.equal(await count(table), 1)
  assert.equal((await api('tickets/job-0')).status, 404)
  assert.equal((await api('tickets/job-0/report')).status, 404)
  assert.equal((await api('tickets/other-id')).status, 200)
  assert.deepEqual(await (await api('customers/1/history')).json(), [])
  const summary = await (await api('tickets?view=dashboard&zone=UTC')).json()
  assert.equal(summary.reduce((total, row) => total + Number(row.weight), 0), 6)
  assert.equal(await count('report_email_links'), 0)
  console.log('PASS linked and unique legacy history removed, related data cascaded, ambiguous and unrelated tickets preserved')

  const batch = { customer: 'BATCH', name: 'Batch example' }
  assert.equal((await api('customers/import', 'POST', { customers: [batch] })).status, 200)
  const [[{ serial }]] = await admin.query("SELECT serial FROM customers WHERE customer = 'BATCH'")
  const beforeEmpty = await snapshot(serial)
  await admin.query(
    `INSERT INTO tickets
       (id, customer, name, contact, mobile, email, address, department, priority,
        requestType, product, brand, model, issue, date)
     VALUES ?`,
    [Array.from({ length: 501 }, (_, n) => [
      'batch-' + n, 'BATCH', 'Batch example', '', '', '', '', 'IT', 'Normal',
      'Project', '', '', '', 'Batch', '2026-01-03',
    ])],
  )
  assert.equal((await remove(serial, beforeEmpty)).status, 409)
  assert.equal(await count('tickets'), 507)
  assert.equal((await remove(serial, await snapshot(serial))).status, 204)
  assert.equal(await count('tickets'), 6)
  console.log('PASS multi-batch deletion requires a fresh snapshot and leaves disputed and unrelated jobs')
})
