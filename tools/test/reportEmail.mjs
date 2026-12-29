import { stage } from './stage.mjs'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import assert from 'node:assert/strict'
import { checkAmcPdf } from './amcPages.mjs'
const amc = process.argv.includes('--amc')
const require = createRequire(new URL('../../backend/package.json', import.meta.url))
const { PDFDocument } = require('pdf-lib')
const nodemailer = require('nodemailer')
Object.assign(process.env, {
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid',
  AGREEMENT_SMTP_USER: 'sender@example.invalid',
  AGREEMENT_SMTP_PASS: 'test',
})
await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const sent = []
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.reportTransport = async (settings, data) => {
      assert.equal(settings.SMTP_HOST, 'smtp.example.invalid')
      sent.push(data)
      return { accepted: [data.to, data.cc].filter(Boolean) }
    }
    return app
  })
  const id = 'iTSS2026-2027/0048SE'
  await admin.execute(
    "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,'C48','Arjun Systems','Arjun Kumar','9000000000','arjun@example.invalid','Chennai','IT','Normal','Service request','Microtek Inverter 850 VA','','','Board fault','2026-12-28 04:30:00','Pending')",
    [id],
  )
  const path = origin + '/api/tickets/' + encodeURIComponent(id) + '/report'
  if (amc) await admin.execute(
    "UPDATE tickets SET requestType='AMC',amcType='Existing AMC',amcNumber='AMC-TEST',amcExpiry='2026-10-10' WHERE id=?", [id])
  const report = {
    date: '2026-12-28',
    serial: 'SR-0048',
    serviceType: amc ? 'Annual Maintenance Contract' : 'On-Call Service',
    ...(amc && { amc: (await (await fetch(path + '?editor=1')).json()).amc }),
    callStatus: 'Completed',
    action: 'Repaired board',
    product: 'Microtek Inverter 850 VA',
    recommendation: 'Tested',
    engineer: 'R. Kadhirvelan',
    otherEngineer: '',
    charges: '250',
    includeGST: false,
  }
  const [[ticket]] = await admin.query('SELECT * FROM tickets WHERE id=?', [id])
  const { snapshot } = snapshotOf({ ...ticket, details: report })
  const state = async () => (await fetch(path + '?editor=1')).json()
  const post = async (suffix, body, method = 'POST') =>
    fetch(path + suffix, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const sign = async (role) => {
    const input = {
      name: 'Arjun Kumar',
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
    const result = await post(
      '?editor=1',
      { version: (await state()).version, role, input, report, snapshot },
      'PUT',
    )
    assert.ok(result.ok, await result.text())
  }
  if (amc) {
    const forged = { ...report, amc: { ...report.amc, status: 'signed' } }
    assert.equal((await post('?editor=1', { report: forged, version: (await state()).version }, 'PUT')).status, 409)
    assert.equal((await state()).report, null)
  }
  await sign('engineer')
  assert.equal((await post('/email/preview', { revision: (await state()).version })).status, 409)
  if (!amc) await sign('customer')
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1340, height: 990 } })
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => console.error(e.message))
    page.on('response', async (r) => {
      if (!r.ok() && r.url().includes('/report')) console.log(r.status(), await r.text())
    })
    await page.goto(origin + '/#tickets')
    await page
      .getByLabel('Actions for ticket ' + id, { exact: true })
      .first()
      .click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    const card = page.getByRole('region', { name: 'Saved service report' })
    await card.getByText('SR-0048', { exact: true }).waitFor()
    await card.getByText(amc ? 'Pending' : 'Signed', { exact: true }).waitFor()
    const exported = page.waitForEvent('download')
    await card.getByRole('button', { name: 'Export PDF' }).click()
    const savedBytes = await readFile(await (await exported).path())
    if (amc) assert.match(await checkAmcPdf(savedBytes), /AMC-TEST/)
    const task = getDocument({ data: new Uint8Array(savedBytes), verbosity: 0 })
    const first = await (await task.promise).getPage(1)
    const text = (await first.getTextContent()).items.map(item => item.str).join(' ')
    await task.destroy()
    assert.match(text, /SR-0048/)
    assert.equal(text.match(/Signed at/g)?.length, amc ? 1 : 2)
    assert.equal(sent.length, 0)
    console.log('PASS saved report signature status and signed PDF export without sending mail')
    await page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    if (amc) {
      await page.getByText(/AMC expired/).first().waitFor()
      const section = page.locator('dialog.service-report .signature-section')
      await section.locator('summary').click()
      await section.getByText('Sign on Device', { exact: true }).click()
      const device = page.locator('dialog.device-review')
      await device.getByText(/I acknowledge the service performed/).waitFor()
      const popup = page.waitForEvent('popup')
      await device.getByText('Click here to read AMC Terms and Conditions').click()
      const terms = await popup
      await terms.getByText('27 clauses').waitFor({ timeout: 6000 })
      await terms.close()
      await device.getByLabel('Customer full name').fill('Arjun Kumar')
      await device.getByRole('checkbox').check()
      const pad = device.locator('canvas')
      await pad.scrollIntoViewIfNeeded()
      const area = await pad.boundingBox()
      await page.mouse.move(area.x + 20, area.y + 20)
      await page.mouse.down()
      await page.mouse.move(area.x + 120, area.y + 70, { steps: 10 })
      await page.mouse.up()
      await device.getByText('Submit Signature').click()
      await device.getByText('Confirm signature').click()
      await section.getByText('Signed', { exact: true }).waitFor()
      const downloaded = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Save PDF', exact: true }).click()
      const { readFileSync } = await import('node:fs')
      const text = await checkAmcPdf(readFileSync(await (await downloaded).path()))
      assert.match(text, /AMC-TEST/)
      assert.match(text, /AMC expired/)
      console.log('PASS on-device AMC report signing, original terms, expired coverage and downloaded PDF')
    }
    const signed = await state()
    const revision = signed.version
    const open = page.locator('.call-workflow').getByRole('button', { name: 'Email Service Report' })
    const preview = page.waitForResponse((r) => r.url() === path + '/email/preview')
    await open.click()
    const response = await preview
    const bytes = await response.body()
    assert.equal(response.status(), 200)
    const pdf = await PDFDocument.load(bytes)
    assert.equal(pdf.getPageCount(), amc ? 5 : 2)
    if (amc) assert.match(await checkAmcPdf(bytes), /AMC-TEST/)
    const editor = page.locator('dialog.signed-delivery')
    const send = editor.getByRole('button', { name: 'Send Email' })
    await editor.getByText('Service-Report-SR-0048.pdf').waitFor()
    assert.equal(await editor.getByText('Signed', { exact: true }).count(), 2)
    if (process.env.P4_SCREEN) await page.screenshot({ path: process.env.P4_SCREEN + 'report.png' })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 768 })
      assert.ok(
        await editor.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll(
              '.delivery-body,.delivery-fields,.delivery-attachment,.delivery-actions',
            ),
          ].every((n) => n.scrollWidth <= n.clientWidth + 1),
        ),
        'Report overflow ' + width,
      )
    }
    assert.equal(await editor.locator('[name=to]').inputValue(), ticket.email)
    if (amc) assert.match(await editor.locator('textarea').inputValue(), /AMC terms/)
    await editor.locator('[name=cc]').fill('cc@example.invalid')
    await editor.locator('[name=subject]').fill('Final report')
    await editor.locator('textarea').fill('Dear customer,\nPlease see the attached document.')
    const body = {
      revision,
      token: response.headers()['x-preview-id'],
      to: ticket.email,
      subject: 'Test',
      message: 'Report',
    }
    for (const patch of [{ subject: 'x\nbcc: test' }, { to: 'bad' }, { cc: ticket.email }])
      assert.equal((await post('/email', { ...body, ...patch })).status, 400)
    assert.equal(sent.length, 0)
    await send.click()
    await editor.getByText(/Mail server accepted/).waitFor()
    assert.equal(sent.length, 1)
    const mail = sent[0]
    assert.equal(mail.subject, 'Final report')
    assert.equal(mail.cc, 'cc@example.invalid')
    assert.equal(mail.to, ticket.email)
    assert.equal(mail.text, 'Dear customer,\nPlease see the attached document.')
    assert.ok(bytes.equals(mail.attachments[0].content))
    const { message } = await nodemailer
      .createTransport({ streamTransport: true, buffer: true })
      .sendMail(mail)
    assert.ok(message.toString().replace(/\s/g, '').includes(bytes.toString('base64')))
    assert.equal((await post('/email', body)).status, 409)
    assert.deepEqual(signed, await state())
    await editor.getByRole('button', { name: 'Done' }).click()
    await open.waitFor()
    const second = await post('/email/preview', { revision })
    const token = second.headers.get('x-preview-id')
    assert.ok(token)
    await second.arrayBuffer()
    await admin.execute('UPDATE tickets SET product=? WHERE id=?', ['Updated', id])
    assert.equal((await post('/email', { ...body, token })).status, 409)
    await admin.execute('UPDATE tickets SET email=? WHERE id=?', ['changed@example.invalid', id])
    assert.equal((await post('/email/preview', { revision })).status, 409)
    assert.equal(sent.length, 1)
    if (amc) {
      // Recreate a pre-upgrade report in the disposable database only.
      const legacy = { ...report }
      delete legacy.amc
      const { hash } = snapshotOf({ ...ticket, details: legacy })
      const signatures = { ...signed.signatures, hash: hash.toString('hex') }
      await admin.execute('UPDATE tickets SET email=? WHERE id=?', [ticket.email, id])
      await admin.execute('UPDATE service_reports SET details=? WHERE ticketId=?',
        [JSON.stringify({ ...legacy, signatures }), id])
      const prior = await state()
      assert.deepEqual(prior.signatures, signatures)
      assert.equal(prior.snapshot.terms.length, 12)
      const old = await post('/email/preview', { revision: prior.version })
      assert.equal(old.status, 200)
      assert.equal((await PDFDocument.load(await old.arrayBuffer())).getPageCount(), 2)
      assert.deepEqual(await state(), prior)
      console.log('PASS historical AMC terms, matching signatures and unchanged report on reprint')
    }
    console.log(
      'PASS signed report, validation, MIME attachment matches preview, stale preview, mobile layout, duplicate prevention and unchanged signatures',
    )
  } finally {
    await browser.close()
  }
})
