import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { newQuotation } from '../../frontend/src/quotation.js'
import { migrateQuotationLinks } from '../../backend/quotationLinkMigration.js'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const api = async (path, body, method = body ? 'POST' : 'GET', expected = 200) => {
    const result = await fetch(origin + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(result.status, expected, method + ' ' + path + ' ' + (result.status === expected ? '' : await result.text()))
    return result.status === 204 ? null : result.json()
  }
  const history = (ticketId, term = '') => api('quotations/history', { ticketId, term, includeCounts: false })
  const path = id => 'tickets/' + encodeURIComponent(id)
  const detail = id => api(path(id) + '?view=history')
  const save = (quote, revision, expected = revision ? 200 : 201) =>
    api('quotations', { quote, revision }, 'POST', expected)
  const old = 'JOB-A'
  const next = 'JOB-B'
  const company = { customer: 'C1', name: 'Example', requestType: 'Product sales',
    issue: 'Printer', date: '2026-05-10T05:00:00.000Z' }
  const add = (id, more) => api('tickets', { ...company, id, ...more }, 'POST', 201)
  const rename = (from, id, more) => api(path(from), { ...company, id, ...more }, 'PUT')
  await admin.query("INSERT INTO customers(customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Example','','','','',''), ('C2','Alternate','','','','','')")
  await add(old)
  const { ticketKey } = await detail(old)
  assert.ok(ticketKey)
  const make = (number, extra = {}) => {
    const quote = { ...newQuotation(), name: company.name, number, reference: old, ...extra }
    Object.assign(quote.items[0], { name: 'Printer', price: '100', quantity: '2' })
    return quote
  }
  const signed = make('Q-SIGNED', { ticketId: old, ticketCustomer: company.customer, ticketKey,
    signer: 'Test Signer', signature: { sealed: true, strokes: [[[10,10],[60,30]]] } })
  await save(signed, 0)
  const original = (await history(old)).rows[0].quote
  assert.equal(original.ticketDate, '2026-05-10')
  assert.ok(!('ticketKey' in original))
  const rendered = async quote => {
    const result = await fetch(origin + '/api/quotations/pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quote }),
    })
    assert.equal(result.status, 200)
    const task = getDocument({ data: new Uint8Array(await result.arrayBuffer()), verbosity: 0 })
    try {
      const content = await (await (await task.promise).getPage(1)).getTextContent()
      return content.items.map(item => item.str).join(' ')
    } finally {
      await task.destroy()
    }
  }
  const signedText = await rendered(original)
  assert.ok(signedText.includes(old))
  // Simulate old installations, including mismatched and unlinked rows.
  const implicit = make('Q-REFERENCE')
  for (const quote of [implicit, make('Q-EXPLICIT', { ticketId: old, ticketCustomer: 'C1' }),
    make('Q-UNLINKED', { ticketId: '' }), make('Q-MISMATCH', { ticketId: old, ticketCustomer: 'C2' }),
    make('Q-CASE', { reference: old.toLowerCase() }), make('Q-DIFFERENT', { name: 'Other' }),
    make('Q-FUTURE', { reference: 'FUTURE' })]) {
    await admin.execute('INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (?,?,?,?)',
      [quote.id, quote.number, JSON.stringify(quote), quote.number + ' ' + quote.reference])
  }
  await admin.query(`CREATE TABLE quotations (
    id INT PRIMARY KEY, createdAt DATETIME, validUntil DATE, name TEXT, mobile TEXT, email TEXT, address TEXT,
    subject TEXT, reference TEXT, products JSON, totalPaise BIGINT, productSearch TEXT
  ) COMMENT='itech.quotations.v1'`)
  await admin.query("GRANT SELECT ON synthetic.quotations TO 'test_host'@'127.0.0.1'")
  await admin.execute("INSERT INTO quotations VALUES (1,NOW(),NOW(),'Example','','','','',?, ?,10000,'printer')",
    [old, JSON.stringify(implicit.items)])
  const snapshots = async () => (await admin.query('SELECT * FROM quotation_records ORDER BY id'))[0]
  const before = await snapshots()
  await migrateQuotationLinks(admin)
  assert.equal((await history(old)).total, 4)
  const originalImplicit = await rendered(implicit)
  await rename(old, next, { date: '2026-05-25T03:00:00.000Z' })
  await add(old, { date: '2026-06-30T03:00:00.000Z' })
  await add('FUTURE')
  await migrateQuotationLinks(admin)
  assert.deepEqual(await snapshots(), before)
  assert.equal((await detail(next)).ticketKey, ticketKey)
  assert.notEqual((await detail(old)).ticketKey, ticketKey)
  for (const id of [old, 'FUTURE']) assert.equal((await history(id)).total, 0)
  assert.equal((await history(undefined, next)).total, 4)
  const linked = (await history(next)).rows
  assert.deepEqual(linked.map(row => row.quote.number).sort(), ['#1', 'Q-EXPLICIT', 'Q-REFERENCE', 'Q-SIGNED'])
  assert.ok(linked.every(row => row.link.id === next && row.link.ticketKey === ticketKey))
  const saved = linked.find(row => row.quote.id === signed.id).quote
  assert.deepEqual(saved, original)
  assert.equal(await rendered(saved), signedText)
  assert.equal(await rendered(implicit), originalImplicit)
  assert.equal((await api(path(next) + '/delete-impact')).counts.quotations, 4)
  assert.equal((await api(path(old) + '/delete-impact')).counts.quotations, 0)
  assert.equal((await api(path(next) + '/challan')).challan.quotation, '', 'Unsigned or unaccepted quotations cannot supply products')
  await save({ ...signed, id: crypto.randomUUID(), number: 'stale' }, 0, 409)
  console.log('PASS repeat backfill, exact matching, number reuse, saved signatures, original PDF dates, archive counts and sales challan')
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#quotation')
    await page.getByLabel('Search quotations').fill('Q-EXPLICIT')
    await page.locator('.quote-history article').filter({ hasText: 'Q-EXPLICIT' }).locator('.customer-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
    const form = page.locator('.quotation-editor')
    await form.locator('.quote-linked').getByText(next, { exact: true }).waitFor()
    assert.equal(await form.getByLabel('Reference', { exact: true }).inputValue(), old)
    await form.getByLabel('Subject', { exact: true }).fill('Updated after rename')
    await form.getByRole('button', { name: 'Save Quotation', exact: true }).click()
    await form.waitFor({ state: 'hidden' })
    const revised = (await history(next)).rows
    assert.equal(revised.find(row => row.quote.number === 'Q-EXPLICIT').quote.subject, 'Updated after rename')
    assert.deepEqual(revised.find(row => row.quote.id === signed.id).quote, original)
    assert.equal((await history(old)).total, 0)
  } finally {
    await browser.close()
  }
  await save(original, 1)
  assert.deepEqual((await history(next)).rows.find(row => row.quote.id === signed.id).quote, original)
  await rename(next, next, { requestType: 'Project' })
  assert.equal((await api(path(next) + '/challan')).quotes.length, 0, 'No project issue has been accepted')
  await rename(next, next, { name: 'Alternate', customer: 'C2' })
  assert.equal((await history(next)).total, 0)
  assert.equal((await api(path(next) + '/delete-impact')).counts.quotations, 4)
  await save(original, 2, 409)
  await rename(next, next)
  await save({ ...original, ticketId: '', signature: undefined }, 2)
  assert.equal((await history(next)).total, 3)
  await save({ ...original, ticketId: old, ticketKey: (await detail(old)).ticketKey, signature: undefined }, 3)
  assert.equal((await history(old)).total, 1)
  await save({ ...original, ticketId: '' }, 3, 409)
  assert.equal((await history(old)).total, 1)
  await api('quotations/' + signed.id, { revision: 4 }, 'DELETE', 204)
  assert.equal((await history(old)).total, 0)
  assert.equal((await api(path(old) + '/delete-impact')).action, 'delete')
  console.log('PASS edit under new number, project challan, customer isolation, unlink, relink, stale revision and delete')
})
