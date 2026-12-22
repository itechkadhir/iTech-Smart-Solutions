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
  const api = (path, method = 'GET', body) => fetch(origin + '/api/' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const remove = (serial, body = { deleteHistory: true }) =>
    api('customers/' + serial, 'DELETE', body)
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
  assert.equal((await remove(3, {})).status, 204)
  assert.equal(await count('tickets'), tickets.length)
  const children = ['service_reports', 'ticket_signatures', 'ticket_products', 'ticket_product_serials']
  // Fail the final customer delete after ticket removal to verify full rollback.
  await admin.query(`CREATE TABLE guard_customer (
    serial INT UNSIGNED PRIMARY KEY, FOREIGN KEY (serial) REFERENCES customers(serial)
  ) ENGINE=InnoDB`)
  await admin.query('INSERT INTO guard_customer VALUES (1)')
  const blocked = await remove(1)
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
  } finally {
    await browser.close()
  }

  const [remaining] = await admin.query('SELECT id FROM tickets ORDER BY id')
  assert.deepEqual(remaining.map(row => row.id), [
    'ambiguous', 'name-only', 'old-client', 'other-id', 'other-key', 'phone-only',
  ])
  assert.equal((await remove(1)).status, 404)
  assert.equal(await count('customers'), 1)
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
  console.log('PASS linked and unique legacy history removed, related data cascaded, ambiguous and unrelated tickets preserved')
})
