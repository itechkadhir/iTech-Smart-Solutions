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
  const email = async revision => {
    const path = 'quotations/' + id + '/email'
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
  await ok(await respond(1, 'Not Accepted'))
  assert.equal((await state()).report, null)
  assert.equal((await respond(1, 'Accepted')).status, 409)
  quote.number = 'QT-001-R1'
  await ok(await post('quotations', { quote, revision: 2, revise: true }))
  await email(3)
  assert.equal((await history()).total, 1)
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', e => console.error(e.message))
    page.on('dialog', d => d.accept())
    await page.goto(origin + '/#quotation')
    await page.getByText('Earlier revisions (1)').click()
    await page.getByRole('button', { name: /QT-001 .*Not Accepted/ }).click()
    await page.getByRole('heading', { name: 'View Quotation' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('Customer response for QT-001-R1').selectOption('Accepted')
    await page.getByText(/Service Report updated/).waitFor()
    const saved = await state()
    const amounts = pricedAmounts(saved.report, '1000')
    assert.equal(amounts.total, quoteTotals(quote).total)
    assert.equal(amounts.quotation, 'QT-001-R1')
    assert.equal(amounts.lines.length, 2)
    const forged = structuredClone(saved.report)
    forged.acceptedQuote.basePaise = 0
    assert.equal((await post(reportPath, { version: saved.version, report: forged }, 'PUT')).status, 409)
    await page.goto(origin + '/#tickets')
    await page.getByLabel('Actions for ticket ' + ticketId, { exact: true }).first().click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const panel = page.locator('.accepted-charges')
    await panel.getByText('QT-001-R1 · Accepted').waitFor()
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
    await editor.getByText('Cancel', { exact: true }).click()
    console.log('PASS single row, revision history, accepted-only transfer, edit/add, mobile, price lock')
  } finally { await browser.close() }
  const first = await state()
  quote.number = 'QT-001-R2'
  quote.items[0].price = '4000'
  await ok(await post('quotations', { quote, revision: 4, revise: true }))
  await email(5)
  assert.deepEqual(await state(), first)
  await ok(await respond(5, 'Accepted'))
  const latest = await state()
  assert.equal(latest.report.acceptedQuote.number, 'QT-001-R2')
  assert.equal((await history()).total, 1)
  const [[ticket]] = await admin.execute('SELECT * FROM tickets WHERE id=?', [ticketId])
  const { snapshot } = snapshotOf({ ...ticket, details: latest.report })
  const { pdf } = await preparePdf(snapshot)
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 })
  const doc = await task.promise
  const text = (await (await doc.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
  assert.match(text, /QT-001-R2/)
  assert.match(text, /Discount/)
  await task.destroy()
  const signed = await ok(await post(reportPath, { report: latest.report, version: latest.version, snapshot,
    role: 'engineer', input: signature }, 'PUT'))
  assert.ok(signed.signatures.engineer)
  quote.number = 'QT-001-R3'
  await ok(await post('quotations', { quote, revision: 6, revise: true }))
  await email(7)
  assert.equal((await respond(7, 'Accepted')).status, 409)
  assert.deepEqual(await state(), signed)
  console.log('PASS revised pricing, GST, advance, PDF and signed report protection')
})
