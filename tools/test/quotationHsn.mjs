import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { stage } from './stage.mjs'

Object.assign(process.env, {
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid', AGREEMENT_SMTP_USER: 'staff@example.invalid',
  AGREEMENT_SMTP_PASS: 'test',
})

async function checkPdf(response) {
  assert.equal(response.status, 200)
  const task = getDocument({ data: new Uint8Array(await response.arrayBuffer()), verbosity: 0 })
  try {
    const page = await (await task.promise).getPage(1)
    const { items } = await page.getTextContent()
    const text = items.map(item => item.str).join(' ')
    assert.match(text, /HSN/)
    const code = items.find(item => item.str === '01234567')
    const second = items.find(item => item.str.includes('Stand'))
    assert.ok(code && second, text)
    assert.ok(!items.some(item => item.str.trim() &&
      Math.abs(item.transform[5] - second.transform[5]) < 3 &&
      Math.abs(item.transform[4] + item.width / 2 - code.transform[4] - code.width / 2) < 23),
    'Missing HSN must leave an empty cell')
    assert.doesNotMatch(text, /99887766|12345678/)
  } finally { await task.destroy() }
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.quotationTransport = async (_, data) => ({ accepted: [data.to] })
    return app
  })
  await admin.query(`INSERT INTO products (name,description,displayOrder,department,classificationType,classificationCode)
    VALUES ('Sample Inverter','',1,'IT','HSN','99887766'),('Sample Inverter','',2,'RETAIL','HSN','01234567'),
      ('Sample Stand','',3,'IT',NULL,NULL),('Sample Support','',4,'IT','SAC','998877')`)
  await admin.query(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
    priority,requestType,product,brand,model,issue,date,status)
    VALUES ('TEST-SALE','C1','Sample','User','9000000000','test@example.invalid','Test','IT','Normal',
    'Product sales','','','','Install',NOW(),'Pending')`)
  const api = (path, body, method = body ? 'POST' : 'GET') => fetch(origin + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = async res => {
    assert.ok(res.ok, res.ok ? '' : await res.text())
    return res.json()
  }
  const path = 'tickets/TEST-SALE/challan'
  const read = async () => json(await api(path))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    page.on('dialog', d => d.accept())
    await page.goto(origin + '/#quotation')
    await page.getByRole('button', { name: 'New Quotation' }).click()
    const editor = page.locator('.quotation-editor')
    const field = name => editor.getByLabel(name, { exact: true })
    await editor.getByPlaceholder('Search by ticket number').fill('TEST-SALE')
    await editor.getByRole('option').filter({ hasText: 'TEST-SALE' }).click()
    await field('Quotation no.').fill('Q-HSN')
    const select = async (index, name) => {
      await field('Product name').nth(index).fill('Sample')
      await editor.getByRole('option', { name, exact: true }).click()
    }
    await select(0, 'Sample Inverter · IT')
    assert.equal(await field('HSN Code').inputValue(), '99887766')
    await field('Product name').fill('Custom')
    assert.equal(await field('HSN Code').count(), 0)
    await select(0, 'Sample Support')
    assert.equal(await field('HSN Code').count(), 0)
    await select(0, 'Sample Inverter · RETAIL')
    assert.equal(await field('HSN Code').inputValue(), '01234567')
    await field('Unit price (₹)').fill('5800')
    await editor.getByRole('button', { name: 'Add Product' }).click()
    await select(1, 'Sample Stand')
    await field('Unit price (₹)').nth(1).fill('500')
    await editor.getByRole('button', { name: 'Save Quotation' }).click()
    await editor.waitFor({ state: 'hidden' })
    const history = async () => json(await api('quotations/history', { groupTickets: true }))
    const { quote } = (await history()).rows[0]
    assert.deepEqual(quote.items.map(i => i.hsn), ['01234567', ''])
    await admin.query("UPDATE products SET classificationCode='12345678' WHERE name='Sample Inverter'")
    const signature = { sealed: false, strokes: [[[10,10],[120,85]]] }
    await json(await api('quotations', { quote: { ...quote, signer: 'Staff', signature }, revision: 1 }))
    const mail = 'quotations/' + quote.id + '/email'
    const preview = await api(mail + '/preview', { revision: 2 })
    await checkPdf(preview)
    await json(await api(mail, { revision: 2, token: preview.headers.get('x-preview-id'),
      to: quote.email, subject: 'Sample', message: 'Test' }))
    const pending = await read()
    assert.equal(pending.challan.quotation, '')
    await page.reload()
    await page.locator('.quote-row-action button').first().click()
    await page.getByRole('menuitem', { name: 'View Quotation' }).click()
    await page.getByText('01234567', { exact: true }).waitFor()
    for (const width of [360, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await page.locator('.ticket-quotes').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await page.getByRole('button', { name: 'Accept Quotation' }).click()
    await page.getByText('Q-HSN · Accepted', { exact: true }).waitFor()
    assert.equal((await admin.query('SELECT COUNT(*) n FROM service_reports'))[0][0].n, 0)
    assert.equal((await api('quotations', { quote, revision: 3 })).status, 409)
    await json(await api('quotations', { quote: { ...quote, number: 'Q-HSN-R1', items: [quote.items[1]] },
      revision: 3, revise: true }))
    assert.equal((await history()).rows[0].acceptedQuote.number, 'Q-HSN')
    const selected = await read()
    assert.equal(selected.challan.quotation, 'Q-HSN')
    assert.deepEqual(selected.challan.items.map(i => [i.description,i.hsn,i.quantity,i.rate]),
      [['Sample Inverter','01234567','1','5800'],['Sample Stand','','1','500']])
    const details = { ...selected.challan, date:'2026-12-25', time:'11:00', person:'Staff',
      phone:'9000000000', transport:'Van', condition:'New', discrepancies:'None' }
    const save = revision => api(path, { action:'save', revision, details }, 'PUT')
    assert.equal((await save(pending.revision)).status, 409)
    const saved = await json(await save(selected.revision))
    assert.equal(saved.challan.total, 630000)
    await checkPdf(await api(path + '/pdf?revision=' + saved.revision))
    // A later acceptance can change the active issue but cannot rewrite a saved delivery.
    const next = { ...quote, id: crypto.randomUUID(), number: 'Q-OTHER', signer: 'Staff', signature }
    await json(await api('quotations', { quote: next, revision: 0 }))
    const nextMail = 'quotations/' + next.id + '/email'
    const nextPreview = await api(nextMail + '/preview', { revision: 1 })
    await nextPreview.arrayBuffer()
    await json(await api(nextMail, { revision: 1, token: nextPreview.headers.get('x-preview-id'),
      to: quote.email, subject: 'Sample', message: 'Test' }))
    const accept = expectedAccepted => api('quotations/response', {
      id: next.id, revision: 1, response: 'Accepted', expectedAccepted,
    })
    assert.equal((await accept(null)).status, 409)
    await json(await accept({ id: quote.id, number: quote.number }))
    const active = (await history()).rows[0]
    assert.equal(active.quote.number, next.number)
    const versions = await json(await api('quotations/history', { ticketKey: active.link.ticketKey }))
    assert.deepEqual(versions.rows.filter(row => row.accepted).map(row => row.quote.number), [next.number])
    assert.deepEqual((await read()).challan, saved.challan)
    console.log('PASS department-specific HSN, blank cells, signed quote, sales acceptance, archived version, saved challan and PDFs')
  } finally { await browser.close() }
})
