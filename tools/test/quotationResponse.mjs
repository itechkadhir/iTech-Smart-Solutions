import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { newItem, newQuotation, quoteTotals } from '../../frontend/src/quotation.js'
import { pricedAmounts } from '../../frontend/src/reportPricing.js'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { preparePdf } from '../../backend/signing/pdf.js'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'

Object.assign(process.env, {
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid', AGREEMENT_SMTP_USER: 'staff@example.invalid',
  AGREEMENT_SMTP_PASS: 'test',
})

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.quotationTransport = async (_, data) => ({ accepted: [data.to] })
    return app
  })
  const ticketId = 'SAMPLE-001'
  await admin.execute(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
    priority,requestType,product,brand,model,issue,date,status,advanceAmount)
    VALUES (?,'C1','Sample','User','9000000000','test@example.invalid','Test','IT','Normal',
    'Service request','Laptop','HP','Pavilion','Display issue',NOW(),'Pending',1000)`, [ticketId])
  const post = (path, body, method = 'POST') => fetch(origin + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const ok = async response => {
    assert.ok(response.ok, response.ok ? '' : await response.text())
    return response.json()
  }
  const reportPath = 'tickets/' + ticketId + '/report?editor=1'
  const state = async () => ok(await fetch(origin + '/api/' + reportPath))
  const history = async () => ok(await post('quotations/history', { term: 'QT-001' }))
  const signature = { sealed: true, strokes: [[[10, 10], [50, 80], [150, 10]]] }
  const quote = { ...newQuotation(), ticketId, ticketCustomer: 'C1', name: 'Sample',
    email: 'test@example.invalid', signer: 'Demo', signature, number: 'QT-001', discount: '100',
    items: [{ ...newItem(), name: 'Display', brand: 'HP', price: '4500' },
      { ...newItem(), name: 'Cable', quantity: '3', price: '100.01', sgst: 0, cgst: 0, igst: 18 }] }
  const id = quote.id
  const email = async (revision, quoteId = id) => {
    const path = 'quotations/' + quoteId + '/email'
    const preview = await post(path + '/preview', { revision })
    assert.ok(preview.ok, preview.ok ? '' : await preview.text())
    await preview.arrayBuffer()
    await ok(await post(path, { revision, token: preview.headers.get('x-preview-id'), to: quote.email,
      subject: 'Sample', message: 'Test' }))
  }
  const respond = (revision, response) => post('quotations/response', { id, revision, response })
  await ok(await post('quotations', { quote, revision: 0 }))
  assert.equal((await respond(1, 'Accepted')).status, 409)
  await email(1)
  assert.equal((await state()).report, null)
  const declineBrowser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await declineBrowser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#quotation')
    await page.locator('.quote-row-action button').first().click()
    await page.getByRole('menuitem', { name: 'View Quotation' }).click()
    await page.getByRole('button', { name: 'Not Accepted', exact: true }).click()
    await page.getByText('QT-001 · Not Accepted', { exact: true }).waitFor()
    assert.equal(await page.locator('.quote-history .row-meta').innerText(), 'QT-001')
    await page.locator('.quote-row-action button').first().click()
    await page.getByRole('menuitem', { name: 'View Quotation' }).click()
    assert.equal(await page.locator('.ticket-quotes .quote-status').innerText(), 'Not Accepted')
    assert.equal((await history()).rows[0].quote.response, 'Not Accepted')
    console.log('PASS Not Accepted button and saved history status')
  } finally { await declineBrowser.close() }
  assert.equal((await state()).report, null)
  assert.equal((await respond(1, 'Accepted')).status, 409)
  const original = structuredClone(quote)
  quote.items[0].price = '4200'
  quote.items[1].name = 'Different cable'
  quote.discount = '50'
  quote.number = 'QT-001-R1'
  await ok(await post('quotations', { quote, revision: 2, revise: true }))
  const acceptVersion = (revision, number) => post('quotations/response', { id, revision, response: 'Accepted', number })
  assert.equal((await acceptVersion(3, 'QT-001-R1')).status, 409)
  assert.equal((await acceptVersion(3, 'unrelated')).status, 409)
  await email(3)
  assert.equal((await history()).total, 1)
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', e => console.error(e.message))
    page.on('dialog', d => d.accept())
    await page.goto(origin + '/#quotation')
    const openView = async () => {
      await page.locator('.quote-row-action button').first().click()
      await page.getByRole('menuitem', { name: 'View Quotation' }).click()
      await page.locator('.ticket-quotes summary').first().waitFor()
    }
    const meta = page.locator('.quote-history .row-meta')
    await meta.getByText('QT-001-R1', { exact: true }).waitFor()
    assert.equal(await meta.innerText(), 'QT-001-R1')
    await openView()
    const drawer = page.locator('.ticket-quotes')
    assert.equal(await drawer.locator('summary').count(), 2)
    assert.equal(await page.getByText(/Version history/).count(), 0)
    const originalButton = drawer.getByRole('button', { name: 'Accept Quotation', exact: true })
    await drawer.getByText('QT-001', { exact: true }).click()
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.ITECH_VERSION_PREVIEW) await page.screenshot({ path: process.env.ITECH_VERSION_PREVIEW + width + '.png' })
    }
    assert.equal(await drawer.locator('details[open]').count(), 1)
    await originalButton.click()
    await page.getByText(/QT-001 · Accepted · Service Report updated/).waitFor()
    await meta.getByText('QT-001', { exact: true }).waitFor()
    assert.equal(await meta.innerText(), 'QT-001')
    assert.equal(await page.locator('.quote-value').innerText(), quoteTotals(original).total)
    const old = (await state()).report
    assert.equal(old.acceptedQuote.number, 'QT-001')
    assert.equal(pricedAmounts(old, '1000').total, quoteTotals(original).total)
    assert.equal((await acceptVersion(3, 'QT-001-R1')).status, 409)
    await openView()
    await drawer.getByText(/Used in Service Report/).waitFor()
    assert.equal(await drawer.locator('.quote-balance strong').innerText(), pricedAmounts(old, '1000').balance)
    if (process.env.ITECH_VERSION_PREVIEW) await page.screenshot({ path: process.env.ITECH_VERSION_PREVIEW + 'Accepted.png' })
    await drawer.getByRole('button', { name: 'Change Quotation' }).click()
    const selectQuote = drawer.getByRole('button', { name: 'Select This Quotation' })
    const confirmation = page.locator('.quote-confirm')
    await drawer.getByText('QT-001-R1', { exact: true }).click()
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.ITECH_VERSION_PREVIEW) await page.screenshot({ path: process.env.ITECH_VERSION_PREVIEW + 'Switch' + width + '.png' })
      await selectQuote.click()
      await confirmation.getByText(quoteTotals(original).total, { exact: true }).waitFor()
      await confirmation.getByText(quoteTotals(quote).total, { exact: true }).waitFor()
      assert.ok(await confirmation.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.ITECH_VERSION_PREVIEW) await page.screenshot({ path: process.env.ITECH_VERSION_PREVIEW + 'Confirm' + width + '.png' })
      await confirmation.getByText('Cancel').click()
    }
    await drawer.getByText('Cancel').click()
    assert.deepEqual((await state()).report, old)
    await drawer.getByRole('button', { name: 'Change Quotation' }).click()
    await selectQuote.click()
    await confirmation.getByText('Confirm Change').click()
    await page.getByText(/QT-001-R1 · Accepted · Service Report updated/).waitFor()
    console.log('PASS earlier declined issue, exact amount, ticket quotation selection, stale rejection and switching')
    const saved = await state()
    const amounts = pricedAmounts(saved.report, '1000')
    assert.equal(amounts.total, quoteTotals(quote).total)
    assert.equal(amounts.quotation, 'QT-001-R1')
    assert.equal(amounts.lines.length, 2)
    const forged = structuredClone(saved.report)
    forged.acceptedQuote.basePaise = 0
    assert.equal((await post(reportPath, { version: saved.version, report: forged }, 'PUT')).status, 409)
    // Switch back to the original after testing the latest version.
    await openView()
    await drawer.getByRole('button', { name: 'Change Quotation' }).click()
    await selectQuote.click()
    await confirmation.getByText('Confirm Change').click()
    await page.getByText(/QT-001 · Accepted · Service Report updated/).waitFor()
    assert.equal((await state()).report.acceptedQuote.number, original.number)
    await page.goto(origin + '/#tickets')
    await page.getByLabel('Actions for ticket ' + ticketId, { exact: true }).first().click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const panel = page.locator('.accepted-charges')
    await panel.getByText('QT-001 · Accepted').waitFor()
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await panel.getByRole('button', { name: 'Edit HP Display' }).click()
    const editor = page.locator('dialog.quotation-editor')
    await editor.waitFor()
    assert.equal(await editor.getByLabel('Quotation no.').inputValue(), 'QT-001-R2')
    await editor.getByText('Cancel', { exact: true }).click()
    await panel.getByText('Add Product').click()
    await editor.waitFor()
    assert.equal(await editor.locator('.quote-item').count(), 3)
    const added = editor.locator('.quote-item').last()
    await added.getByRole('combobox', { name: 'Product name' }).fill('New sample product')
    await added.getByLabel(/Unit price/).fill('100')
    await editor.getByText('Save Quotation', { exact: true }).click()
    await panel.getByText(/QT-001-R2 saved/).waitFor()
    const draft = await ok(await post('quotations/revisions', { id }))
    assert.equal(draft.quote.discount, original.discount)
    assert.deepEqual(draft.quote.items.map(item => [item.name, item.price]),
      [['Display', '4500'], ['Cable', '100.01'], ['New sample product', '100']])
    assert.equal((await state()).report.acceptedQuote.number, original.number)
    await panel.getByText('Add Product').click()
    await editor.waitFor()
    assert.equal(await editor.locator('.quote-item').count(), 4)
    await editor.getByText('Cancel', { exact: true }).click()
    await page.goto(origin + '/#quotation')
    await page.reload()
    await openView()
    await drawer.getByRole('button', { name: 'Change Quotation' }).click()
    await drawer.getByText('QT-001-R2', { exact: true }).click()
    assert.equal(await drawer.locator('details[open] button.quote-select').count(), 0)
    assert.equal(await selectQuote.count(), 1)
    console.log('PASS draft excluded from selection')
    console.log('PASS single row, revision history, accepted-only transfer, edit/add, mobile, price lock')
  } finally { await browser.close() }
  const first = await state()
  const revisionDraft = await ok(await post('quotations/revisions', { id }))
  await ok(await post('quotations', { quote: { ...revisionDraft.quote, signature }, revision: revisionDraft.revision }))
  await email(8)
  assert.deepEqual(await state(), first)
  await ok(await respond(8, 'Accepted'))
  await ok(await acceptVersion(9, 'QT-001-R1'))
  const second = { ...quote, id: crypto.randomUUID(), number: 'SECOND' }
  await ok(await post('quotations', { quote: second, revision: 0 }))
  await email(1, second.id)
  await ok(await post('quotations/response', { id: second.id, revision: 1, response: 'Accepted' }))
  assert.equal((await state()).report.acceptedQuote.number, second.number)
  const grouped = await ok(await post('quotations/history', { groupTickets: true }))
  assert.equal(grouped.total, 1)
  const searched = await ok(await post('quotations/history', { groupTickets: true, term: 'QT-001' }))
  assert.equal(searched.rows[0].quote.number, 'SECOND')
  const all = await ok(await post('quotations/history', { ticketKey: grouped.rows[0].link.ticketKey }))
  assert.deepEqual(all.rows.map(row => row.quote.number).sort(), ['QT-001', 'QT-001-R1', 'QT-001-R2', 'SECOND'])
  assert.deepEqual(all.rows.filter(row => row.accepted).map(row => row.quote.number), ['SECOND'])
  assert.equal((await post('quotations/response', { id, revision: 11, number: 'QT-001', response: 'Accepted',
    expectedAccepted: { id, number: 'QT-001-R1' } })).status, 409)
  assert.equal((await state()).report.acceptedQuote.number, second.number)
  const prior = await ok(await post('quotations/revisions', { id }))
  assert.equal(prior.accepted, null)
  assert.equal(prior.quote.acceptedEarlier, undefined)
  assert.ok(prior.earlier.every(item => item.response !== 'Accepted'))
  await ok(await acceptVersion(11, 'QT-001-R2'))
  const other = await ok(await post('quotations/revisions', { id: second.id }))
  assert.equal(other.quote.response, 'Superseded')
  console.log('PASS intermediate revision and one active acceptance across separate quotations')
  const latest = await state()
  assert.equal(latest.report.acceptedQuote.number, 'QT-001-R2')
  assert.equal(latest.report.acceptedQuote.lines.at(-1).name, 'New sample product')
  assert.equal((await history()).total, 1)
  const [[ticket]] = await admin.execute('SELECT * FROM tickets WHERE id=?', [ticketId])
  const { snapshot } = snapshotOf({ ...ticket, details: latest.report })
  const { pdf } = await preparePdf(snapshot)
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 })
  const doc = await task.promise
  const text = (await (await doc.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
  assert.match(text, /QT-001-R2/)
  assert.match(text, /Discount/)
  assert.match(text, /New sample product/)
  await task.destroy()
  const signed = await ok(await post(reportPath, { report: latest.report, version: latest.version, snapshot,
    role: 'engineer', input: signature }, 'PUT'))
  assert.ok(signed.signatures.engineer)
  quote.number = 'QT-001-R3'
  await ok(await post('quotations', { quote, revision: 12, revise: true }))
  await email(13)
  assert.equal((await respond(13, 'Accepted')).status, 409)
  assert.equal((await acceptVersion(13, 'QT-001')).status, 409)
  const versions = await ok(await post('quotations/revisions', { id }))
  assert.equal(versions.signed, true)
  assert.deepEqual(versions.earlier.filter(item => item.response === 'Accepted').map(item => item.number), ['QT-001-R2'])
  assert.deepEqual(await state(), signed)
  console.log('PASS revised pricing, GST, advance, PDF and signed report protection')
})
