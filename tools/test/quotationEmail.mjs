import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { newItem, newQuotation } from '../../frontend/src/quotation.js'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'

const nodemailer = createRequire(new URL('../../backend/package.json', import.meta.url))('nodemailer')

async function checkAttachment(bytes, tax, total, mixed = false) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const document = await task.promise
    const page = await document.getPage(1)
    const { items } = await page.getTextContent()
    const text = items.map((item) => item.str).join('').replace(/[\s₹]/g, '')
    if (mixed) assert.ok(text.includes('118.00'))
    else assert.equal(text.match(/118\.03/g)?.length, 2)
    for (const component of ['SGST', 'CGST']) assert.ok(text.includes(component + '(9%)' + tax))
    assert.ok(text.includes('GrandTotal' + total))
    assert.ok(text.includes('SampleSignatory'))
  } finally {
    await task.destroy()
  }
}

Object.assign(process.env, {
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid',
  AGREEMENT_SMTP_USER: 'sender@example.invalid',
  AGREEMENT_SMTP_PASS: 'fixture',
})

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const sent = []
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.quotationTransport = async (settings, data) => {
      assert.equal(settings.SMTP_HOST, 'smtp.example.invalid')
      if (data.to.startsWith('reject')) return { accepted: [] }
      sent.push(data)
      return {
        accepted: [data.to, data.cc].filter((value) => value && !value.startsWith('reject')),
      }
    }
    return app
  })
  const post = (path, body) =>
    fetch(origin + '/api/quotations' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const quote = {
    ...newQuotation(),
    name: 'Arjun Systems',
    contact: 'Arjun Kumar',
    number: 'Q-2026-0142',
    email: 'arjun@example.invalid',
    signer: 'Sample Signatory',
    address: '12 Lake Road, Chennai 600042',
    date: '2026-12-28',
    valid: '2027-01-27',
    ticketId: 'iTSS2026-2027/0048SA',
    ticketCustomer: 'cust-48',
    subject: 'Supply of Microtek Inverter',
    payment: '50% advance on order confirmation.\nBalance before delivery.',
  }
  await admin.execute(
    "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,gst,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,?,?,?,'9000000000',?,?,'GST123','IT','Normal','Product sales','','','','Microtek Inverter','2026-12-28 04:30:00','Pending')",
    [quote.ticketId, quote.ticketCustomer, quote.name, quote.contact, quote.email, quote.address],
  )
  quote.items = ['Microtek Inverter', 'Battery'].map((name) => ({
    ...newItem(), name, price: '100.03',
  }))
  const path = '/' + quote.id + '/email'
  const save = async (revision) => {
    const res = await post('', { quote, revision })
    assert.ok(res.ok, await res.text())
  }
  await save(0)
  assert.equal((await post(path + '/preview', { revision: 1 })).status, 409)
  quote.signature = {
    sealed: true,
    strokes: [
      [
        [30, 110],
        [85, 30],
        [70, 120],
        [120, 80],
        [138, 110],
        [235, 60],
      ],
    ],
  }
  await save(1)
  const before = async () =>
    (await admin.query('SELECT details,revision,updatedAt FROM quotation_records'))[0][0]
  const snapshot = await before()
  const draft = async (revision) => {
    const res = await post(path + '/preview', { revision })
    assert.ok(res.ok, res.ok ? '' : await res.text())
    await res.arrayBuffer()
    return {
      revision,
      token: res.headers.get('x-preview-id'),
      to: quote.email,
      subject: 'Test',
      message: 'Test',
    }
  }
  const pending = await draft(2)
  for (const patch of [
    { to: 'bad' },
    { cc: quote.email },
    { cc: 'invalid' },
    { subject: 'header\ninjection' },
    { message: '' },
  ]) {
    assert.equal((await post(path, { ...pending, ...patch })).status, 400)
  }
  assert.equal((await post(path, { ...pending, to: 'reject@example.invalid' })).status, 502)
  assert.deepEqual(await before(), snapshot)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => console.error(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url())
    })
    // Optionally exercise Vite's development worker loader with only the fixture API.
    const portal = process.env.EMAIL_DEV === '1' ? 'http://127.0.0.1:5173' : origin
    if (portal !== origin)
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        const response = await route.fetch({
          url: origin + url.pathname + url.search,
          maxRedirects: 0,
        })
        await route.fulfill({ response })
      })
    await page.goto(portal + '/#quotation')
    const action = async (name) => {
      await page.locator('.quote-history .customer-menu-trigger').first().click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    const modal = page.locator('.quotation-email')
    const button = (name) => modal.getByRole('button', { name, exact: true })
    const preview = page.waitForResponse((r) => r.url().endsWith('/email/preview') && r.ok())
    await action('Send Email')
    const response = await preview
    const bytes = await response.body()
    await page.waitForSelector(
      '.email-pages canvas[aria-label="Quotation page 1"][aria-busy="false"]',
    )
    await modal.getByText('Page 1 of 2').waitFor()
    assert.equal(await modal.locator('input[name=to]').inputValue(), quote.email)
    assert.match(await modal.locator('textarea').inputValue(), /₹236\.06 including GST/)
    assert.ok(await modal.getByText('Authorized signature & seal').isVisible())
    if (process.env.EMAIL_SCREEN) await page.screenshot({ path: process.env.EMAIL_SCREEN })
    await button('Next PDF page').click()
    await page.waitForSelector(
      '.email-pages canvas[aria-label="Quotation page 2"][aria-busy="false"]',
    )
    await modal.getByText('Page 2 of 2').waitFor()
    await button('Previous PDF page').click()
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 780 })
      assert.ok(
        await modal.evaluate((el) =>
          [el, el.querySelector('.ticket-fields'), el.querySelector('.email-pages')].every(
            (node) => node.scrollWidth <= node.clientWidth + 1,
          ),
        ),
        'overflow ' + width,
      )
    }
    assert.equal(sent.length, 0)
    await modal.locator('input[name=to]').fill('buyer@example.invalid')
    await modal.locator('input[name=cc]').fill('office@example.invalid')
    await modal.locator('input[name=subject]').fill('Revised subject')
    await modal.locator('textarea').fill('Dear Arjun,\nSigned quotation attached.')
    await button('Send Email').click()
    await modal.getByText(/Mail server accepted the email/).waitFor()
    assert.equal(sent.length, 1)
    const mail = sent[0]
    assert.equal(mail.to, 'buyer@example.invalid')
    assert.equal(mail.cc, 'office@example.invalid')
    assert.equal(mail.subject, 'Revised subject')
    assert.equal(mail.text, 'Dear Arjun,\nSigned quotation attached.')
    assert.equal(mail.attachments.length, 1)
    assert.equal(mail.attachments[0].filename, 'Quotation-Q-2026-0142.pdf')
    assert.ok(bytes.equals(mail.attachments[0].content))
    await checkAttachment(mail.attachments[0].content, '18.00', '236.06')
    // Serialize the message with the production mail library, without opening a network socket.
    const stream = nodemailer.createTransport({ streamTransport: true, buffer: true })
    const { message, envelope } = await stream.sendMail(mail)
    assert.deepEqual(envelope.to, [mail.to, mail.cc])
    assert.ok(message.toString().replace(/\s/g, '').includes(bytes.toString('base64')))
    const after = await before()
    const decode = (value) => (typeof value === 'string' ? JSON.parse(value) : value)
    const { emailedAt, ...rest } = decode(after.details)
    assert.ok(Date.parse(emailedAt))
    assert.deepEqual(rest, decode(snapshot.details))
    assert.equal(after.revision, snapshot.revision)
    assert.deepEqual(after.updatedAt, snapshot.updatedAt)
    assert.equal((await post(path, pending)).status, 409)
    assert.equal(
      (await post(path, { ...pending, token: response.headers()['x-preview-id'] })).status,
      409,
    )
    await button('Close').click()
    await action('View Quotation')
    await page.locator('.quotation-view').getByRole('button', { name: 'Send Email' }).click()
    await modal.getByText(/Last accepted by mail server/).waitFor()
    page.once('dialog', (dialog) => dialog.dismiss())
    await button('Send Email').click()
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.ok(await page.locator('.quotation-view').isVisible())
    assert.equal(sent.length, 1)
    const stale = await draft(2)
    quote.signature.sealed = false
    await save(2)
    assert.equal((await post(path, stale)).status, 409)
    const fresh = await draft(3)
    const results = await Promise.all(
      [1, 2].map(() => post(path, { ...fresh, cc: 'reject@example.invalid' })),
    )
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
    assert.equal((await results.find((r) => r.ok).json()).ccRejected, true)
    assert.equal(sent.length, 2)
    delete quote.signature
    await save(3)
    await page.reload()
    await action('Send Email')
    await modal.getByText(/needs an authorized signature/).waitFor()
    assert.equal(await button('Send Email').count(), 0)
    await button('Close').click()

    // A signed quote saved before per-line GST must still send its original total.
    const previous = { ...rest, id: crypto.randomUUID(), number: 'Q-HISTORICAL' }
    delete previous.pricingVersion
    await admin.execute(
      "INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (?,?,?,'')",
      [previous.id, previous.number, JSON.stringify(previous)],
    )
    await page.reload()
    const olderPreview = page.waitForResponse(
      (r) => r.url().endsWith('/' + previous.id + '/email/preview') && r.ok(),
    )
    await page.getByLabel('Actions for quotation ' + previous.number, { exact: true }).click()
    await page.getByRole('menuitem', { name: 'Send Email', exact: true }).click()
    const historicalBytes = await (await olderPreview).body()
    assert.match(await modal.locator('textarea').inputValue(), /₹236\.08 including GST/)
    await button('Send Email').click()
    await modal.getByText(/Mail server accepted the email/).waitFor()
    assert.equal(sent.length, 3)
    assert.match(sent[2].text, /₹236\.08 including GST/)
    assert.ok(historicalBytes.equals(sent[2].attachments[0].content))
    await checkAttachment(historicalBytes, '18.01', '236.08')
    // An identical mixed-rate quote issued under version 2 keeps its original
    // discount allocation in both the message and the signed attachment.
    for (const [version, expected, tax] of [[2, '317.83', '9.00'], [newQuotation().pricingVersion, '317.81', '8.99']]) {
      await button('Close').click()
      const mixed = { ...rest, id: crypto.randomUUID(), number: 'Q-MIX-' + version,
        pricingVersion: version, discount: '0.17',
        items: [0, 9, 0].map((rate, i) => ({ ...newItem(), name: 'Item ' + i, price: '100', sgst: rate, cgst: rate })) }
      await admin.execute(
        "INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (?,?,?,'')",
        [mixed.id, mixed.number, JSON.stringify(mixed)],
      )
      await page.reload()
      const preview = page.waitForResponse(r => r.url().endsWith('/' + mixed.id + '/email/preview') && r.ok())
      await page.getByLabel('Actions for quotation ' + mixed.number, { exact: true }).click()
      await page.getByRole('menuitem', { name: 'Send Email', exact: true }).click()
      const bytes = await (await preview).body()
      const expectedText = '₹' + expected + ' including GST'
      assert.ok((await modal.locator('textarea').inputValue()).includes(expectedText))
      await button('Send Email').click()
      await modal.getByText(/Mail server accepted the email/).waitFor()
      assert.ok(sent.at(-1).text.includes(expectedText))
      assert.ok(bytes.equals(sent.at(-1).attachments[0].content))
      await checkAttachment(bytes, tax, expected, true)
    }
    console.log('PASS current and historical rounding in quotation email text and exact signed PDFs')
    console.log(
      'Quotation email, exact signed attachment, preview pages, responsive layout, rejection, resend and revision checks passed',
    )
  } finally {
    await browser.close()
  }
})
