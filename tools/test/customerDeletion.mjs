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
  const impact = async path => {
    const response = await api(path + '/delete-impact')
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.match(result.impactVersion, /^[a-f0-9]{64}$/)
    return result
  }
  const confirmImpact = ({ action, impactVersion }) => ({ action, impactVersion })
  const count = async table => (await admin.query('SELECT COUNT(*) AS n FROM ??', [table]))[0][0].n
  const archivedAt = async serial =>
    (await admin.execute('SELECT archivedAt FROM customers WHERE serial=?', [serial]))[0][0].archivedAt
  const customers = [
    { customer: 'ABC', name: 'Sample', mobile: '111', email: 'one@example.test' },
    { customer: 'abc', name: 'Sample', mobile: '222', email: 'two@example.test' },
    { customer: 'OLD', name: 'Previous client' },
    { customer: 'EMPTY', name: 'No linked records' },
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
      'Test issue', '2026-01-02 10:00:00', ['Pending', 'Completed'][i % 2], 'Test', key,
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
         (ticketId, lineNo, product, brand, model, problem)
       VALUES (?, 1, 'Fixture', '', '', '')`, [id],
    )
    await admin.query('INSERT INTO ticket_product_serials VALUES (?, 1, ?)', [line.insertId, id])
  }
  const empty = await impact('customers/4')
  assert.equal(empty.action, 'delete')
  assert.equal(empty.counts.tickets, 0)
  // Even an unlinked deletion must roll back when the database refuses it.
  await admin.query(`CREATE TABLE guard_customer (
    serial INT UNSIGNED PRIMARY KEY, FOREIGN KEY (serial) REFERENCES customers(serial)
  ) ENGINE=InnoDB`)
  await admin.query('INSERT INTO guard_customer VALUES (4)')
  assert.equal((await remove(4, confirmImpact(empty))).status, 503)
  assert.equal(await count('customers'), 4)
  await admin.query('DELETE FROM guard_customer WHERE serial = 4')
  assert.equal((await remove(4, {})).status, 204)
  assert.equal(await count('customers'), 3)

  // Explicit IDs and history keys remain case-sensitive. Hidden profiles still
  // disambiguate legacy tickets with a shared phone or email.
  const selected = await impact('customers/1')
  assert.equal(selected.action, 'archive')
  assert.equal(selected.counts.tickets, 15)
  assert.equal(selected.counts.signatures, 1)
  assert.equal(selected.counts.reports, 1)
  assert.equal((await impact('customers/2')).counts.tickets, 2)
  const oldClient = await impact('customers/3')
  assert.equal(oldClient.action, 'archive')
  assert.equal(oldClient.counts.tickets, 1)
  assert.equal((await remove(3, {})).status, 409)
  assert.equal((await remove(1)).status, 409)
  assert.equal((await remove(1, { action: 'delete', impactVersion: selected.impactVersion })).status, 409)
  assert.equal(await archivedAt(1), null)
  assert.equal(await archivedAt(3), null)

  // Simulate a failed archive without interfering with later UI writes.
  await admin.query(`CREATE TRIGGER reject_archive BEFORE UPDATE ON customers
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fixture'`)
  try {
    assert.equal((await remove(1, confirmImpact(selected))).status, 503)
    assert.equal(await archivedAt(1), null)
  } finally {
    await admin.query('DROP TRIGGER reject_archive')
  }
  const ticketSnapshot = async () => Promise.all(
    ['tickets', 'service_reports', 'ticket_signatures', 'ticket_products', 'ticket_product_serials']
      .map(async table => (await admin.query('SELECT * FROM ?? ORDER BY 1', [table]))[0]),
  )
  const before = await ticketSnapshot()
  assert.equal(before[0].length, tickets.length)
  for (const rows of before.slice(1)) assert.equal(rows.length, 2)
  console.log('PASS impact counts, legacy matching, rollback and unconfirmed deletion protection')

  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#tickets')
    const results = page.locator('.results')
    await results.getByText('1–10 of 21 tickets', { exact: true }).waitFor()
    await results.getByLabel('Next', { exact: true }).click()
    await results.getByText('11–20 of 21 tickets', { exact: true }).waitFor()
    await page.locator('#sidebar a[href="#customer-register"]').click()
    const confirm = page.locator('dialog.delete-customer')
    for (const action of ['Cancel', 'Archive customer']) {
      await page.getByLabel('Actions for Sample', { exact: true }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await confirm.getByRole('button', { name: 'Archive customer', exact: true }).waitFor()
      assert.match(await confirm.innerText(), /\b15\b/)
      await confirm.getByRole('button', { name: action, exact: true }).click()
      await confirm.waitFor({ state: 'detached' })
      if (action === 'Cancel') {
        assert.equal(await archivedAt(1), null)
        assert.deepEqual(await ticketSnapshot(), before)
      }
    }
    await page.getByText('Customer archived.', { exact: true }).waitFor()
    await page.getByLabel('Actions for Sample', { exact: true }).waitFor({ state: 'detached' })
    await page.locator('#sidebar a[href="#tickets"]').click()
    await results.getByText(/of 21 tickets/).waitFor()
    assert.equal(await results.locator('article').count(), 10)
    console.log('PASS cancel, archive and retained active tickets after navigating from page 2')
  } finally {
    await browser.close()
  }

  assert.ok(await archivedAt(1))
  assert.equal(await archivedAt(2), null)
  assert.equal(await count('customers'), 3)
  assert.deepEqual(await ticketSnapshot(), before)
  assert.equal((await remove(1)).status, 404)
  for (const id of ['job-0', 'other-id']) {
    assert.equal((await api('tickets/' + id)).status, 200)
    assert.equal((await api('tickets/' + id + '/report')).status, 200)
  }
  const summary = await (await api('tickets?view=dashboard&zone=UTC')).json()
  assert.equal(summary.reduce((total, row) => total + Number(row.weight), 0), tickets.length)
  const customerRows = async options =>
    (await (await api('customers/search', 'POST', options)).json()).rows.map(row => row.customer)
  assert.deepEqual(await customerRows({ term: 'Sample' }), ['abc'])
  assert.deepEqual(await customerRows({ history: true, register: true, batch: 1 }), ['OLD'])
  assert.deepEqual(await customerRows({ history: true, paged: true }), ['OLD'])
  const staleSelection = await api('tickets', 'POST', {
    id: 'stale-customer', customer: 'ABC', name: 'Sample', requestType: 'Project', issue: 'Test',
  })
  assert.equal(staleSelection.status, 409)
  assert.equal(await count('tickets'), tickets.length)
  console.log('PASS archive retains all original ticket data and blocks selection from stale forms')

  // A report created after the confirmation opened changes its impact. Even if
  // the only ticket is later archived, it still protects its parent customer.
  await admin.query(`INSERT INTO service_reports (ticketId, details) VALUES ('old-client','{}')`)
  assert.equal((await remove(3, confirmImpact(oldClient))).status, 409)
  assert.equal(await archivedAt(3), null)
  const linked = await impact('tickets/old-client')
  assert.equal(linked.action, 'archive')
  assert.equal((await api('tickets/old-client', 'DELETE', confirmImpact(linked))).status, 204)
  const protectedParent = await impact('customers/3')
  assert.equal(protectedParent.action, 'archive')
  assert.equal(protectedParent.counts.tickets, 1)
  assert.equal((await remove(3, {})).status, 409)
  assert.equal((await remove(3, confirmImpact(protectedParent))).status, 204)
  assert.ok(await archivedAt(3))
  assert.equal(await count('tickets'), tickets.length)
  assert.equal(await count('service_reports'), 3)
  console.log('PASS stale confirmation rejected and archived tickets continue to protect their customer')
})
