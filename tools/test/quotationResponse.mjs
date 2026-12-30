import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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

for (const requestType of ['Service request', 'Project']) await stage(async ({ admin, host, serve, hostPool }) => {
  const project = requestType === 'Project'
  const advance = project ? null : '1000'
  console.log('Testing quotation responses for', requestType)
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.quotationTransport = async (_, data) => ({ accepted: [data.to] })
    return app
  })
  const ticketId = project ? 'iTSS2026-2027/0003PR' : 'SAMPLE-001'
  await admin.execute(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
    priority,requestType,product,brand,model,issue,date,status,advanceAmount)
    VALUES (?,'C1','Sample','User','9000000000','test@example.invalid','Test','IT','Normal',
    ?,?,?,?,?,NOW(),'Pending',?)`, [ticketId, requestType, project ? '' : 'Laptop',
    project ? '' : 'HP', project ? '' : 'Pavilion', project ? 'Install displays' : 'Display issue', advance])
  const post = (path, body, method = 'POST') => fetch(origin + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const ok = async response => {
    assert.ok(response.ok, response.ok ? '' : await response.text())
    return response.json()
  }
  const reportPath = 'tickets/' + encodeURIComponent(ticketId) + '/report?editor=1'
  const state = async () => ok(await fetch(origin + '/api/' + reportPath))
  const history = async () => ok(await post('quotations/history', { term: 'QT-001' }))
  const signature = { sealed: true, strokes: [[[10, 10], [50, 80], [150, 10]]] }
  const quote = { ...newQuotation(), ticketId, ticketCustomer: 'C1', name: 'Sample',
    email: 'test@example.invalid', signer: 'Demo', signature, number: 'QT-001', discount: '100',
    items: [{ ...newItem(), name: 'Display', brand: 'HP', price: '4500', hsn: '01234567' },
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
  if (project) {
    const empty = await state()
    assert.equal(empty.ticketServiceType, 'Project')
    const report = { date: '2026-12-30', serial: ticketId, product: '', serviceType: 'On-Call Service',
      action: '', recommendation: '', engineer: 'other', otherEngineer: 'Sample',
      charges: '20', includeGST: false }
    assert.equal((await post(reportPath, { version: empty.version, report }, 'PUT')).status, 409)
    assert.equal((await state()).report, null)
  }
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
  quote.items[0].hsn = '1234'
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
    if (project) {
      await page.goto(origin + '/#tickets')
      await page.getByLabel('Actions for ticket ' + ticketId, { exact: true }).first().click()
      await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
      const docs = page.locator('.oc-docs')
      await docs.getByText('Delivery Challan').waitFor()
      assert.equal(await docs.getByText('Service Report').count(), 0)
      await page.locator('.linked-quotes').getByText('View Quotation').click()
      await drawer.getByText(/ · Project/).waitFor()
      await drawer.getByText('QT-001', { exact: true }).click()
      await originalButton.click()
      await docs.getByText('Service Report').waitFor()
      const saved = page.getByRole('region', { name: 'Saved service report' })
      await saved.getByText('View Report').waitFor()
      const download = page.waitForEvent('download')
      await saved.getByText('Export PDF').click()
      const bytes = await readFile(await (await download).path())
      const output = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
      const pdf = await output.promise
      const firstPage = (await (await pdf.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
      assert.match(firstPage, /Project/)
      assert.match(firstPage, /QT-001/)
      assert.doesNotMatch(firstPage, /QT-001-R1|Different cable/)
      await output.destroy()
      for (const width of [360, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        assert.ok(await docs.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      }
      await page.goto(origin + '/#quotation')
      await page.reload()
      const dc = await ok(await fetch(origin + '/api/tickets/' + encodeURIComponent(ticketId) + '/challan'))
      assert.deepEqual(dc.quotes.map(q => q.number), ['QT-001'])
      assert.deepEqual(dc.quotes[0].items.map(p => [p.hsn, p.rate]), [['01234567','4500.00'],['','100.01']])
      console.log('PASS Project ticket report and challan use the exact accepted issue')
    } else {
      await originalButton.click()
      await page.getByText(/QT-001 · Accepted · Service Report updated/).waitFor()
    }
    await meta.getByText('QT-001', { exact: true }).waitFor()
    assert.equal(await meta.innerText(), 'QT-001')
    assert.equal(await page.locator('.quote-value').innerText(), quoteTotals(original).total)
    const old = (await state()).report
    assert.equal(old.acceptedQuote.number, 'QT-001')
    assert.equal(pricedAmounts(old, advance).total, quoteTotals(original).total)
    assert.equal((await acceptVersion(3, 'QT-001-R1')).status, 409)
    await openView()
    await drawer.getByText(/Used in Service Report/).waitFor()
    assert.equal(await drawer.locator('.quote-balance strong').innerText(), pricedAmounts(old, advance).balance || quoteTotals(original).total)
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
    assert.equal(saved.report.serviceType, project ? 'Project' : 'On-Call Service')
    const amounts = pricedAmounts(saved.report, advance)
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
    if (project) {
      assert.equal(await page.getByLabel('Type of service call').inputValue(), 'Project')
      assert.equal(await page.locator('.call-options').getByText('Product Receipt').count(), 0)
      await page.getByLabel('Action taken by the service engineer').fill('Installed the display')
      await page.getByRole('button', { name: 'Completed', exact: true }).last().click()
      await page.getByRole('button', { name: 'Save Report', exact: true }).click()
      await page.getByText('Report saved', { exact: true }).waitFor()
    }
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    const priorIssues = await ok(await post('quotations/revisions', { id }))
    const beforeReport = await state()
    const editor = panel.locator('.report-product-editor')
    const editDisplay = panel.getByRole('button', { name: 'Edit HP Display' })
    await editDisplay.click()
    await editor.waitFor()
    assert.equal(await editor.getByLabel('Unit price (₹)', { exact: true }).inputValue(), '4500')
    await editor.getByText('Cancel', { exact: true }).click()
    assert.deepEqual(await state(), beforeReport)
    await panel.getByRole('button', { name: 'Add Product' }).click()
    assert.ok(await editor.getByText('Add to Report').isDisabled())
    await editor.getByLabel('Brand Name').fill('Belkin')
    await editor.getByRole('combobox', { name: 'Product Name' }).fill('HDMI cable')
    await editor.getByLabel('Unit price incl. tax (₹)').fill('354')
    assert.equal(await editor.getByLabel('Unit price (₹)', { exact: true }).inputValue(), '300.00')
    await editor.getByLabel('Quantity').fill('2')
    await editor.getByText('Product total ₹708.00').waitFor()
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 1020 })
      await editor.scrollIntoViewIfNeeded()
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.ITECH_VERSION_PREVIEW) await page.screenshot({ path: process.env.ITECH_VERSION_PREVIEW + 'Product' + width + '.png' })
    }
    await editor.getByText('Add to Report').click()
    await editDisplay.click()
    assert.equal(await editor.getByLabel('Brand Name').inputValue(), 'HP')
    assert.equal(await editor.getByRole('combobox', { name: 'Product Name' }).inputValue(), 'Display')
    await editor.getByRole('combobox', { name: 'Product Name' }).fill('replacement display')
    await editor.getByLabel('Unit price (₹)', { exact: true }).fill('4200')
    await editor.getByText('Update Product').click()
    assert.equal(await page.locator('dialog.quotation-editor').count(), 0)
    await page.getByRole('button', { name: 'Save Report', exact: true }).click()
    await page.getByText('Report saved', { exact: true }).waitFor()
    const changed = await state()
    assert.deepEqual(changed.report.acceptedQuote, beforeReport.report.acceptedQuote)
    assert.deepEqual(await ok(await post('quotations/revisions', { id })), priorIssues)
    assert.equal((await history()).total, 1)
    const expected = quoteTotals({ ...original, items: [
      { ...original.items[0], price: '4200' }, original.items[1],
      { ...newItem(), name: 'HDMI cable', price: '354', quantity: '2', inclusive: true },
    ] }, true)
    const updated = pricedAmounts(changed.report, advance)
    assert.equal(updated.base, '₹5,000.03')
    assert.deepEqual(updated.taxes, expected.taxes)
    assert.equal(updated.discount, '₹100.00')
    assert.equal(updated.lines[0].name, 'HP replacement display')
    assert.equal(updated.lines[2].quantity, 2)
    const [[source]] = await admin.execute('SELECT * FROM tickets WHERE id=?', [ticketId])
    const review = snapshotOf({ ...source, details: changed.report }).snapshot
    const pdfTask = getDocument({ data: new Uint8Array((await preparePdf(review)).pdf), verbosity: 0 })
    const reportPdf = await pdfTask.promise
    const reportText = (await (await reportPdf.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
    assert.match(reportText, /Belkin HDMI cable/)
    assert.match(reportText, /HP replacement display/)
    await pdfTask.destroy()
    await page.reload()
    await page.getByLabel('Actions for ticket ' + ticketId, { exact: true }).first().click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await panel.getByText('Belkin HDMI cable', { exact: true }).waitFor()
    await panel.getByText('HP replacement display', { exact: true }).waitFor()
    await panel.getByText('Total amount ' + updated.total, { exact: true }).waitFor()
    console.log('PASS direct report add/edit, cancellation, reload, GST, discount, PDF, unchanged quotation')
    // Create a separate draft explicitly to exercise subsequent changes of accepted quotation.
    const next = { ...original, number: 'QT-001-R2', signature: undefined,
      items: [...original.items, { ...newItem(), name: 'New sample product', price: '100' }] }
    await ok(await post('quotations', { quote: next, revision: priorIssues.revision, revise: true }))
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
  assert.equal(latest.report.reportProducts, undefined)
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
  if (project) {
    assert.match(text, /Project/)
    assert.match(text, /Installed the display/)
    assert.match(text, /Customer Requirement/)
    assert.equal(snapshot.report.serviceType, 'Project')
    assert.equal(snapshot.terms[0].title, 'Service Working Hours')
  }
  assert.match(text, /Discount/)
  assert.match(text, /New sample product/)
  await task.destroy()
  const reportToSign = { ...latest.report, reportProducts: first.report.reportProducts }
  const signedView = snapshotOf({ ...ticket, details: reportToSign }).snapshot
  const signed = await ok(await post(reportPath, { report: reportToSign, version: latest.version, snapshot: signedView,
    role: 'engineer', input: signature }, 'PUT'))
  assert.equal(signed.snapshot.amounts.lines.at(-1).name, 'Belkin HDMI cable')
  assert.ok(signed.signatures.engineer)
  assert.equal((await post(reportPath, { version: signed.version,
    report: latest.report }, 'PUT')).status, 409)
  quote.number = 'QT-001-R3'
  await ok(await post('quotations', { quote, revision: 12, revise: true }))
  await email(13)
  assert.equal((await respond(13, 'Accepted')).status, 409)
  assert.equal((await acceptVersion(13, 'QT-001')).status, 409)
  const versions = await ok(await post('quotations/revisions', { id }))
  assert.equal(versions.signed, true)
  assert.deepEqual(versions.earlier.filter(item => item.response === 'Accepted').map(item => item.number), ['QT-001-R2'])
  assert.deepEqual(await state(), signed)
  if (project) {
    const completed = await ok(await post(reportPath, { report: signed.report, version: signed.version, snapshot: signedView,
      role: 'customer', input: { name: 'Test Customer', strokes: signature.strokes } }, 'PUT'))
    assert.ok(completed.signatures.customer && completed.signatures.engineer)
    assert.deepEqual(await state(), completed)
    assert.equal((await respond(13, 'Accepted')).status, 409)
    assert.deepEqual(await state(), completed)
    console.log('PASS saved Project PDF export, both signatures and protected charges')
  }
  console.log('PASS revised pricing, GST, advance, PDF and signed report protection')
})
