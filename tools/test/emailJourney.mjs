import assert from 'node:assert/strict'
// Match the backend's dynamic import. The CommonJS entry has a separate transport.
import nodemailer from '../../backend/node_modules/nodemailer/dist/esm/nodemailer.js'
import { mock } from 'node:test'
import { chromium } from 'playwright-core'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { publicSite } from '../../backend/signing/public.js'
import { liveTransfers } from '../../backend/signing/store.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { borderedTerms } from '../../backend/termsPdf.js'
import { serviceReportVersion } from '../../frontend/src/serviceReportTerms.js'
import { warrantyVersion } from '../../frontend/src/warrantyTerms.js'
import customerWorker from '../../frontend/worker.signing.js'
import { migrate } from '../../backend/tc/migration.mjs'
import { grantTeamTables, capturePdf, stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

// The browser's HTTPS requests are fulfilled in process. Only the disposable
// customer listener receives them. The browser cannot resolve internet hosts.
const site = 'https://itech-sign-dev.nitheenkumar042.workers.dev'
const settings = {
  AGREEMENT_SMTP_HOST: '127.0.0.1',
  AGREEMENT_SMTP_PORT: '1',
  AGREEMENT_SMTP_USER: 'sender@example.invalid',
  AGREEMENT_SMTP_PASS: 'synthetic',
  REPORT_EMAIL_ENABLED: 'true',
  AGREEMENT_PUBLIC_URL: site,
  PUBLIC_APP_URL: 'http://127.0.0.1:3112',
  SIGNING_LOCAL_ONLY: 'true',
}
const cases = [
  ['Service request', 'On-Call Service', 'service'],
  ['Warranty', 'Warranty', 'warranty'],
  ['AMC', 'Annual Maintenance Contract', 'amc'],
]

function simulatedMailbox() {
  const stream = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  const messages = []
  // Intercept only the final transport in this test process. Exercise the real
  // application templates, attachment preparation and MIME serialization.
  const capture = {
    async sendMail(data) {
      const { message, envelope } = await stream.sendMail({ ...data })
      assert.deepEqual(envelope.to, [data.to])
      assert.equal(envelope.from, settings.AGREEMENT_SMTP_USER)
      for (const file of data.attachments || []) {
        assert.ok(message.toString().replace(/\s/g, '').includes(file.content.toString('base64')))
      }
      messages.push(data)
      return { accepted: [data.to] }
    },
    close() {},
  }
  mock.method(nodemailer, 'createTransport', (options) => {
    assert.equal(options.host, settings.AGREEMENT_SMTP_HOST)
    assert.equal(options.requireTLS, true)
    return capture
  })
  return { messages, capture }
}

function customerRoute(origin) {
  const binding = {
    fetch(input, init) {
      const { pathname, search } = new URL(input)
      return fetch(origin + pathname + search, { ...init, duplex: 'half', redirect: 'error' })
    },
  }
  return async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== site || url.hash) return route.abort()
    const reply = await customerWorker.fetch(
      new Request(url, {
        method: request.method(),
        headers: await request.allHeaders(),
        body: request.postDataBuffer(),
      }),
      { SIGNING: binding },
    )
    return route.fulfill({
      status: reply.status,
      headers: Object.fromEntries(reply.headers),
      body: Buffer.from(await reply.arrayBuffer()),
    })
  }
}

async function customerSigns(browser, origin, mail, key, id, onReview) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  try {
    await page.context().route('**/*', customerRoute(origin))
    await page.setContent(mail.html)
    const link = page.getByRole('link', { name: /Review and Sign/ })
    const href = await link.getAttribute('href')
    assert.ok(href.startsWith(site + '/sign/#') && mail.text.includes(href))
    assert.ok(mail.subject.includes(id) && mail.text.includes(id))
    assert.equal(mail.text.includes('Minimum service charge'), key === 'service')
    if (key === 'service') assert.ok(!mail.attachments)
    else {
      const file = new URL('../../backend/' + key + 'Terms.pdf', import.meta.url)
      assert.equal(mail.attachments.length, 1)
      assert.ok(mail.attachments[0].content.equals(await borderedTerms(file)))
    }
    await link.click()
    await page.getByText('Review Service Report', { exact: true }).click()
    await page.getByText(id, { exact: true }).first().waitFor()
    assert.ok(page.url() === site + '/sign/')
    assert.equal(await page.locator('.review-terms').getAttribute('href'), key === 'service' ? '?terms=service#report' : '?terms=' + key)
    await onReview()
    await page.getByLabel('Customer full name').fill('Test Customer')
    await page.getByRole('checkbox').check()
    const canvas = page.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 16, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(box.x + 115, box.y + 60, { steps: 12 })
    await page.mouse.up()
    await page.getByText('Submit Signature', { exact: true }).click()
    await page.getByText('Confirm signature', { exact: true }).click()
    await page.getByText(/service report has been signed successfully/).waitFor()
    await page.goto(href)
    const review = page.waitForResponse(site + '/sign/review')
    await page.getByText('Review Service Report', { exact: true }).click()
    assert.equal((await review).status(), 410)
    assert.equal(await page.locator('canvas').count(), 0)
  } finally {
    await page.close()
  }
}

async function exercise(browser, origin, customerOrigin, admin, messages, [requestType, serviceType, key]) {
  const id = 'SAMPLE-' + key
  const email = key + '@example.invalid'
  await admin.execute(
    "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,?,'Sample Workshop','Demo User','9000000000',?,'Test street','IT','Normal',?,'Printer','Demo','M12','Test issue','2026-12-28 04:30:00','Pending')",
    [id, id, email, requestType],
  )
  if (key === 'amc')
    await admin.execute(
      "UPDATE tickets SET amcType='Existing AMC',amcNumber='AMC-TEST',amcExpiry='2027-10-10' WHERE id=?",
      [id],
    )
  const path = origin + '/api/tickets/' + id + '/report'
  const state = async () => (await fetch(path + '?editor=1')).json()
  const before = await state()
  const report = {
    date: '2026-12-28',
    serial: 'SR-' + key,
    serviceType,
    ...(key === 'amc' && { amc: before.amc }),
    ...(key === 'service' && { serviceReportVersion }),
    ...(key === 'warranty' && { warrantyVersion }),
    callStatus: 'Completed',
    action: 'Repaired board',
    product: 'Printer',
    recommendation: 'Tested',
    engineer: 'R. Kadhirvelan',
    otherEngineer: '',
    charges: '250',
    includeGST: false,
  }
  const [[ticket]] = await admin.query('SELECT * FROM tickets WHERE id=?', [id])
  const { snapshot } = snapshotOf({ ...ticket, details: report })
  const post = (suffix, body, method = 'POST') =>
    fetch(path + suffix, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const input = {
    name: 'Test Engineer',
    sealed: true,
    strokes: [
      [
        [10, 10],
        [140, 95],
        [210, 65],
      ],
    ],
  }
  const saved = await post(
    '?editor=1',
    { version: before.version, role: 'engineer', input, report, snapshot },
    'PUT',
  )
  assert.ok(saved.ok, saved.ok ? '' : await saved.text())
  const engineer = (await state()).signatures.engineer
  assert.ok(engineer)
  const staff = await browser.newPage({ serviceWorkers: 'block' })
  await staff.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  staff.setDefaultTimeout(12000)
  try {
    await staff.goto(origin + '/#tickets')
    await chooseTicketAction(staff, id, 'View Tickets')
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const section = staff.locator('.signature-section')
    await section.locator('summary').click()
    await section.getByRole('button', { name: 'Send Email', exact: true }).click()
    await section.getByText('Email Sent', { exact: true }).waitFor()
    assert.equal(messages.length, 1)
    const invite = messages.shift()
    assert.equal(invite.to, email)
    assert.doesNotMatch(invite.text, /technician has this report open/)
    const [[link]] = await admin.execute('SELECT deadline,viewed FROM report_email_links WHERE ticketId=?', [id])
    assert.ok(Math.abs(link.deadline - Date.now() - 48 * 3600000) < 30000)
    assert.equal(link.viewed, 0)
    const reopen = async () => {
      await chooseTicketAction(staff, id, 'View Tickets')
      await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    }
    await staff.reload()
    if (key !== 'service') {
      await reopen()
      await section.getByText('Email Sent', { exact: true }).waitFor()
    }
    await customerSigns(browser, customerOrigin, invite, key, id, async () => {
      if (key === 'service') return
      await staff.bringToFront()
      await section.getByText('Viewed', { exact: true }).waitFor()
      if (key === 'warranty') await staff.reload()
    })
    if (key !== 'amc') await reopen()
    await staff.bringToFront()
    await section.getByText('Signed', { exact: true }).waitFor()
    const after = await state()
    assert.deepEqual(after.signatures.engineer, engineer)
    assert.ok(after.signatures.customer.strokes.length)
    const preview = await post('/email/preview', { revision: after.version })
    assert.equal(preview.status, 200)
    const pdf = Buffer.from(await preview.arrayBuffer())
    capturePdf('report-' + key, pdf)
    const body = {
      revision: after.version,
      token: preview.headers.get('x-preview-id'),
      to: email,
      subject: 'Final report',
      message: 'Signed report attached.',
    }
    const sent = await post('/email', body)
    assert.ok(sent.ok, sent.ok ? '' : await sent.text())
    assert.equal(messages.length, 1)
    const final = messages.shift()
    assert.equal(final.to, email)
    assert.equal(final.attachments.length, 1)
    assert.ok(final.attachments[0].content.equals(pdf))
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
    assert.equal((await post('/email', body)).status, 409)
    assert.deepEqual((await state()).signatures, after.signatures)
    assert.equal(messages.length, 0)
    console.log(
      'PASS',
      key,
      'invitation, terms, customer signing, replay prevention, staff update, exact signed PDF and duplicate prevention',
    )
  } finally {
    await staff.close()
  }
}

Object.assign(process.env, settings)
await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { messages, capture } = simulatedMailbox()
  const transfers = liveTransfers(hostPool, { ...signingConfig(settings), agreementOrigin: () => site })
  const customer = await serve(
    () =>
      publicSite(
        {
          customer: (action, token, input) => transfers.customer(action, token, input, true),
        },
        { origin: site },
        process.env.ITECH_TEST_SIGNING_ROOT,
      ),
    { signing: true, worker: false },
  )
  assert.equal(new URL(customer.origin).hostname, '127.0.0.1')
  const { origin } = await serve(
    (url) => {
      const app = host.team(hostPool, {
        pool: featurePool,
        port: new URL(url).port,
        signatures: staffRoutes(transfers, { ...settings, SIGNING_STAFF_ORIGIN: url }),
      })
      app.locals.reportTransport = async (options, data) => {
        assert.equal(options.SMTP_HOST, settings.AGREEMENT_SMTP_HOST)
        return capture.sendMail(data)
      }
      return app
    },
    { worker: false },
  )
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    for (const args of cases) await exercise(browser, origin, customer.origin, admin, messages, args)
  } finally {
    await browser.close()
    mock.restoreAll()
  }
})
