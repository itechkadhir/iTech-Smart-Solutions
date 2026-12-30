import { serviceReportVersion } from '../../frontend/src/serviceReportTerms.js'
import { chooseTicketAction } from './ticketMenu.mjs'
import { approve, approveOnDevice, captureReportEmail, checkSigningTerms } from './agreements.mjs'
import assert from 'node:assert/strict'
import { liveTransfers } from '../../backend/signing/store.js'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import { startPortal } from '../portal.mjs'
import { freePort, grantTeamTables, stage } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { emailReady, message, sendEmail } from '../../backend/signing/mail.js'

const post = (body, origin, extra = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', origin, ...extra },
  body: JSON.stringify(body),
})
const report = {
  serial: 'SYNTHETIC',
  serviceReportVersion,
  date: '2026-04-01',
  product: 'Sample product',
  serviceType: 'On-Call Service',
  action: 'First action',
  recommendation: 'Review',
  charges: '1000',
  includeGST: true,
  engineer: 'R. Kadhirvelan',
  otherEngineer: '',
}
const ink = {
  name: 'Test Signer',
  consent: true,
  remarks: 'Example only',
  strokes: [
    [
      [30, 100],
      [280, 35],
      [50, 160],
      [320, 122],
    ],
  ],
}
const env = { PUBLIC_APP_URL: 'https://sign.example.test' }
const cert = signingConfig(env)
assert.equal(cert.hours, 48)
assert.throws(() => signingConfig({ PUBLIC_APP_URL: 'http://localhost:5173' }))
assert.throws(() => signingConfig({ PUBLIC_APP_URL: 'http://sign.example.test' }))
assert.equal(emailReady(env), false)

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const manual = process.argv.includes('--review')
  let transfers
  const customer = await serve((origin) => {
    transfers = liveTransfers(hostPool, manual ? { ...cert, origin, preview: true } : cert)
    return publicSite(transfers, { origin }, process.env.ITECH_TEST_SIGNING_ROOT)
  }, { signing: true })
  const outbox = []
  const capture = async (settings, target, url) =>
    outbox.push(message(target, url, settings.SMTP_FROM))
  let config
  const app = await serve((origin) => {
    config = { ...env, SIGNING_STAFF_ORIGIN: origin }
    if (manual) {
      config.PUBLIC_APP_URL = customer.origin
      config.SIGNING_LOCAL_ONLY = 'true'
    }
    return host.team(hostPool, {
      pool: featurePool,
      port: new URL(origin).port,
      signatures: staffRoutes(transfers, config, capture),
    })
  })
  const api = app.origin + '/api/'
  const create = async (id) => {
    const ticket = {
      id,
      name: 'Example Company',
      mobile: '9876543210',
      email: id === 'OTHER' ? 'reports@example.test' : 'customer@example.test',
      issue: 'Test issue',
      department: 'Private unit',
      advanceAmount: '300.25',
      priority: 'High',
      contact: 'Fixture',
      address: 'Test address',
      requestType: 'Service request',
    }
    const submit = data => fetch(api + 'tickets', post(data, app.origin))
    if (id === 'TEST-1') {
      const proof = await approve(app.origin, ticket, customer.origin, true)
      assert.equal((await submit({ ...ticket, agreement: proof, issue: 'Changed' })).status, 403)
      assert.equal((await submit({ ...ticket, agreement: proof })).status, 403)
    }
    const agreement = await approve(app.origin, ticket, customer.origin)
    const results = await Promise.all([submit({ ...ticket, agreement }), submit({ ...ticket, agreement })])
    assert.deepEqual(results.map(r => r.status).sort(), [201, 403])
    const detail = api + 'tickets/' + id
    const history = await fetch(detail + '?view=history')
    assert.equal(history.headers.get('cache-control'), 'no-store')
    const acknowledged = await history.json()
    assert.deepEqual(acknowledged.creationSignature, [[[10, 40], [70, 90]]])
    const plain = await (await fetch(detail)).json()
    assert.ok(!('creationSignature' in plain || 'creationSignedAt' in plain))
    const [signed] = await admin.execute(
      'SELECT signedAt, consentVersion FROM ticket_signatures WHERE ticketId = ?', [id],
    )
    assert.equal(signed.length, 1)
    assert.ok(signed[0].signedAt)
    assert.equal(acknowledged.creationSignedAt, signed[0].signedAt.replace(' ', 'T') + 'Z')
    assert.equal(signed[0].consentVersion, 2)
    console.log('PASS ticket agreement, stored drawing, draft integrity and concurrent single use')
    const url = api + 'tickets/' + id + '/report'
    const result = await fetch(url, { ...post(report, app.origin), method: 'PUT' })
    assert.ok(result.ok)
    return url
  }
  const url = await create('TEST-1')
  await create('OTHER')
  await admin.query("UPDATE tickets SET name='Another customer' WHERE id='OTHER'")
  const reassigned = await fetch(api + 'tickets/OTHER?view=history')
  const changed = await reassigned.json()
  assert.ok(!('creationSignature' in changed || 'creationSignedAt' in changed || 'signedAtUtc' in changed))
  await admin.query("UPDATE tickets SET name='Example Company' WHERE id='OTHER'")
  await admin.query("UPDATE tickets SET feedback='Internal only' WHERE id='TEST-1'")
  const existing = async () =>
    Promise.all(
      ['tickets', 'customers', 'service_reports', 'ticket_signatures'].map(async (table) => {
        const [rows] = await admin.query('SELECT * FROM ??', [table])
        const [[ddl]] = await admin.query('SHOW CREATE TABLE ??', [table])
        return { rows, ddl }
      }),
    )
  const original = await existing()
  const restarted = await serve(() => host.team(hostPool, { pool: featurePool, port: 0 }))
  const persisted = await fetch(restarted.origin + '/api/tickets/TEST-1?view=history')
  assert.deepEqual((await persisted.json()).creationSignature, [[[10, 40], [70, 90]]])
  console.log('PASS fresh host reads the stored ticket signature without the original signing session')
  if (manual) {
    console.log('Synthetic review only. Use dummy marks. No messages will be sent.')
    console.log('Ready ' + app.origin + '/#tickets')
    await new Promise((done) => {
      const timer = setTimeout(done, 30 * 60000)
      process.once('SIGINT', () => {
        clearTimeout(timer)
        done()
      })
    })
    return
  }
  const staff = (
    action,
    body,
    headers = { 'X-Signing-Intent': 'staff', 'Sec-Fetch-Site': 'same-origin' },
  ) => fetch(api + 'signatures/' + action, post(body, app.origin, headers))
  const publicCall = (action, token, body = {}) =>
    fetch(customer.origin + '/sign/' + action, post({ token, ...body }, customer.origin))
  const generate = async (send = staff) => {
    const res = await send('generate', { ticketId: 'TEST-1' })
    assert.equal(res.status, 200, await errorOnly(res))
    const lines = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    async function read() {
      while (true) {
        const at = pending.indexOf('\n')
        if (at >= 0) {
          const line = pending.slice(0, at)
          pending = pending.slice(at + 1)
          if (line) return JSON.parse(line)
        } else {
          const chunk = await lines.read()
          assert.ok(!chunk.done)
          pending += chunk.value
        }
      }
    }
    const link = await read()
    assert.equal(link.type, 'ready')
    return { ...link, read }
  }
  assert.equal((await staff('generate', { ticketId: 'TEST-1' }, {})).status, 403)
  assert.equal((await staff('agreement-device', {}, {})).status, 403)
  for (const path of ['/', '/api/signatures/agreement-device', '/api/tickets', '/api/tickets/TEST-1?view=history', '/api/signatures/history', '/index.html']) {
    assert.equal((await fetch(customer.origin + path)).status, 404)
  }
  assert.equal(
    (await publicCall('review', randomBytes(32).toString('base64url'))).status,
    410,
  )
  // Simulate expiry without changing the system clock or keeping the test alive.
  cert.hours = 0
  const expired = await generate()
  cert.hours = 48
  assert.equal((await publicCall('review', expired.token)).status, 410)
  const first = await generate()
  const landing = await fetch(customer.origin + '/sign/')
  assert.equal(landing.headers.get('referrer-policy'), 'no-referrer')
  assert.equal((await publicCall('sign', first.token, ink)).status, 400)
  assert.equal((await publicCall('review', first.token, { ticketId: 'OTHER' })).status, 400)
  const review = await publicCall('review', first.token)
  assert.equal(review.headers.get('cache-control'), 'no-store')
  const body = await review.json()
  assert.equal((await first.read()).type, 'viewed')
  assert.ok(
    !/Private unit|Internal only|OTHER|priority|feedback|department/.test(
      JSON.stringify(body),
    ),
  )
  assert.equal(body.snapshot.amounts.total, '₹1,180.00')
  assert.equal(body.snapshot.amounts.advance, '₹300.25')
  assert.equal(body.snapshot.amounts.balance, '₹879.75')
  for (const change of [
    { consent: false },
    { rating: 0 },
    { rating: 6 },
    { rating: '4' },
    { rating: 3.5 },
    { name: '  ' },
    { strokes: [] },
    {
      strokes: [
        [
          [50, 20],
          [50, 20],
        ],
      ],
    },
    {
      strokes: [
        [
          [30, 10],
          [901, 50],
        ],
      ],
    },
    { strokes: '<svg/>' },
    { ticketId: 'OTHER' },
    { amount: 1 },
  ]) {
    assert.equal((await publicCall('sign', first.token, { ...ink, ...change })).status, 400)
  }
  assert.equal(
    (await publicCall('sign', first.token, { ...ink, remarks: 'x'.repeat(100000) })).status,
    413,
  )
  const signingUrl = first.origin + '/sign/#' + first.token
  const target = { ...body.snapshot, expiresAt: first.expiresAt }
  await assert.rejects(sendEmail(env, target, signingUrl), /SMTP/)
  Object.assign(config, {
    SMTP_USER: 'test',
    SMTP_PASS: 'dummy',
    SMTP_HOST: 'smtp.invalid',
    SMTP_FROM: 'staff@example.test',
  })
  assert.equal((await staff('email', { id: first.id, token: first.token })).status, 204)
  assert.deepEqual(outbox[0], message(target, signingUrl, config.SMTP_FROM))
  delete config.SMTP_HOST
  assert.equal((await staff('revoke', { id: first.id })).status, 204)
  assert.equal((await publicCall('review', first.token)).status, 410)
  const old = await generate()
  const live = await generate()
  assert.equal((await publicCall('review', old.token)).status, 410)
  await publicCall('review', live.token)
  await live.read()
  const results = Promise.all([1, 2, 3].map(() => publicCall('sign', live.token, ink)))
  const event = await live.read()
  assert.deepEqual(event.input.strokes, ink.strokes)
  assert.equal((await staff('ack', { id: live.id, nonce: event.nonce })).status, 204)
  assert.deepEqual((await results).map((r) => r.status).sort(), [200, 410, 410])
  assert.equal((await publicCall('review', live.token)).status, 410)
  const dispute = await generate()
  await publicCall('review', dispute.token)
  await dispute.read()
  const correction = publicCall('correct', dispute.token, { reason: 'Check the sample' })
  const request = await dispute.read()
  assert.equal(request.input.reason, 'Check the sample')
  await staff('ack', { id: dispute.id, nonce: request.nonce })
  assert.equal((await correction).status, 200)
  assert.equal((await publicCall('sign', dispute.token, ink)).status, 410)
  const stale = await generate()
  await admin.query("UPDATE tickets SET issue='Changed' WHERE id='TEST-1'")
  assert.equal((await publicCall('review', stale.token)).status, 410)
  await admin.query("UPDATE tickets SET issue='Test issue' WHERE id='TEST-1'")
  assert.deepEqual(await existing(), original)
  const [tables] = await admin.query("SHOW TABLES LIKE 'service_sign%'")
  assert.equal(tables.length, 0)
  console.log(
    'PASS one-use live transfer, scoped review, correction, replacement, stale version, email, no service report signature tables or record changes',
  )
  // The Worker already serves the fixture UI and API on the same origin.
  const worker = process.env.ITECH_TEST_WORKER === '1'
  const port = worker ? new URL(app.origin).port : await freePort()
  const proxy = worker ? null : await startPortal(app.origin, { port })
  try {
    config.SIGNING_STAFF_ORIGIN = 'http://127.0.0.1:' + port
    Object.assign(config, {
      REPORT_EMAIL_ENABLED: 'true',
      AGREEMENT_SMTP_USER: 'agreements@example.test',
      AGREEMENT_SMTP_PASS: 'test-only',
      AGREEMENT_SMTP_HOST: 'smtp.invalid',
    })
    await browserFlow(config.SIGNING_STAFF_ORIGIN, customer.origin, outbox, hostPool)
  } finally {
    await proxy?.close()
  }
  const after = await existing()
  const rated = after[2].rows.find(row => row.ticketId === 'OTHER')
  const details = typeof rated.details === 'string' ? JSON.parse(rated.details) : rated.details
  assert.deepEqual(details, { ...report, rating: 5 })
  const previous = original[2].rows.find(row => row.ticketId === 'OTHER')
  Object.assign(previous, { details: rated.details, updatedAt: rated.updatedAt })
  assert.deepEqual(after, original)
  console.log('PASS edited report retains feedback, unrelated records unchanged')
  // The shared HTTPS listener should admit only explicitly emailed reports.
  const local = { PUBLIC_APP_URL: customer.origin, SIGNING_LOCAL_ONLY: 'true' }
  const [[persistedCorrection]] = await admin.query("SELECT correction FROM report_email_links WHERE ticketId='OTHER'")
  assert.equal(persistedCorrection.correction, 'Check test details')
  // Start the separate notification-only scenario without the previous customer correction.
  await admin.query("DELETE FROM report_email_links WHERE ticketId='OTHER'")
  const notifyPort = await freePort()
  const notifySettings = {
    ...config, ...local, AGREEMENT_NOTIFY_FALLBACK: 'true',
    REPORT_EMAIL_ENABLED: 'true', REPORT_NOTIFY_FALLBACK: 'true',
    SIGNING_STAFF_ORIGIN: 'http://127.0.0.1:' + notifyPort,
  }
  const notifyApi = await serve(origin => host.team(hostPool, {
    pool: featurePool, port: new URL(origin).port,
    signatures: staffRoutes(liveTransfers(hostPool, signingConfig(local)), notifySettings, capture),
  }))
  const notifyPortal = worker ? null : await startPortal(notifyApi.origin, { port: notifyPort })
  if (worker) notifySettings.SIGNING_STAFF_ORIGIN = notifyApi.origin
  try {
    await notificationFlow(notifySettings.SIGNING_STAFF_ORIGIN, outbox)
  } finally {
    await notifyPortal?.close()
  }
  const shared = liveTransfers(hostPool, {
    ...signingConfig(local),
    agreementOrigin: () => env.PUBLIC_APP_URL,
  })
  const settings = { ...config, ...local, AGREEMENT_PUBLIC_URL: env.PUBLIC_APP_URL, REPORT_NOTIFY_FALLBACK: 'true' }
  const portal = await serve((origin) => {
    settings.SIGNING_STAFF_ORIGIN = origin
    return host.team(hostPool, {
      pool: featurePool,
      port: new URL(origin).port,
      signatures: staffRoutes(shared, settings, capture),
    })
  })
  const send = (action, fields) => fetch(portal.origin + '/api/signatures/' + action,
    post(fields, portal.origin, { 'X-Signing-Intent': 'staff', 'Sec-Fetch-Site': 'same-origin' }))
  const { id, token } = await generate(send)
  const open = () => shared.customer('review', token, {}, true)
  await assert.rejects(open(), { status: 410 })
  settings.REPORT_EMAIL_ENABLED = 'false'
  assert.equal((await send('email', { id, token })).status, 409)
  await assert.rejects(open(), { status: 410 })
  settings.REPORT_EMAIL_ENABLED = 'true'
  assert.equal((await send('email', { id, token })).status, 204)
  assert.ok(outbox.at(-1).text.includes(env.PUBLIC_APP_URL + '/sign/#' + token))
  assert.equal((await open()).snapshot.ticket.id, 'TEST-1')
  assert.equal((await send('revoke', { id })).status, 204)
  await assert.rejects(open(), { status: 410 })
  console.log('PASS shared HTTPS signing accepts emailed reports only, respects revocation')
  let limited = false
  for (let i = 0; i < 65 && !limited; i++) {
    limited = (await publicCall('review', 'bad')).status === 429
  }
  assert.ok(limited)
  console.log('PASS public rate limit')
})

async function errorOnly(response) {
  return response.ok ? '' : (await response.text()).slice(0, 120)
}

async function notificationFlow(origin, outbox) {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    await page.goto(origin + '/#new-ticket')
    const form = page.locator('dialog.new-ticket')
    await form.getByLabel('Customer name').fill('Fixture <Example>')
    await form.locator('[name=requestType]').selectOption('Service')
    await form.locator('[name=serviceType]').selectOption('Service request')
    await form.getByLabel('Email ID').fill('notify@example.test')
    const initial = outbox.length
    const send = form.getByRole('button', { name: 'Send email' })
    await send.click()
    await form.getByText(/Select Sign on Device/).waitFor()
    const mail = outbox.at(-1)
    assert.equal(mail.to, 'notify@example.test')
    assert.equal(mail.from, 'agreements@example.test')
    assert.match(mail.html, /Fixture &lt;Example&gt;/)
    assert.match(mail.html, /Minimum service charge/)
    assert.doesNotMatch(mail.text + mail.html, /https?:|#ticket|href=/)
    await send.click()
    await form.getByText(/wait a minute before resending/).waitFor()
    await approveOnDevice(page, form)
    assert.equal(outbox.length, initial + 1)
    console.log('PASS local notification only, duplicate prevention and optional device signature')
    await page.goto(origin + '/#tickets')
    await page.reload()
    await chooseTicketAction(page, 'OTHER', 'View Tickets')
    await page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const section = page.locator('.signature-section')
    await section.locator('summary').click()
    const sendReport = section.getByRole('button', { name: 'Send Email', exact: true })
    await sendReport.click()
    await section.getByText(/Select Sign on Device/).waitFor()
    const reportMail = outbox.at(-1)
    assert.equal(reportMail.to, 'reports@example.test')
    assert.equal(reportMail.from, 'agreements@example.test')
    assert.match(reportMail.subject, /Service report ready/)
    assert.match(reportMail.html, /Minimum service charge/)
    assert.doesNotMatch(reportMail.html + reportMail.text, /https?:|href=|#ticket|ticket creation/)
    assert.equal(await section.getByText('Revoke Signing Link').count(), 0)
    await sendReport.click()
    await section.getByText(/wait a minute before resending/).waitFor()
    assert.equal(outbox.length, initial + 2)
    await section.getByText('Sign on Device', { exact: true }).click()
    await page.locator('dialog.device-review').getByLabel('Customer full name').waitFor()
    console.log('PASS local report notification, duplicate prevention and on-device signing')
  } finally {
    await browser.close()
  }
}

async function browserFlow(origin, publicOrigin, outbox, hostPool) {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  const errors = []
  const monitor = (page) => {
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('console', (entry) => {
      if (entry.type() === 'error') errors.push(entry.text().slice(0, 60))
    })
  }
  try {
    const staff = await browser.newPage()
    monitor(staff)
    const writes = []
    staff.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().endsWith('/report?editor=1')) writes.push(r.postDataJSON())
    })
    await staff.goto(origin + '/#new-ticket')
    const form = staff.locator('dialog.new-ticket')
    await form.getByLabel('Customer name').fill('Fixture <Example>')
    const initial = outbox.length
    await form.locator('[name=requestType]').selectOption('Service')
    await form.locator('[name=serviceType]').selectOption('Service request')
    await approveOnDevice(staff, form)
    assert.equal(outbox.length, initial)
    await form.getByLabel('Email ID').fill('fixture@example.test')
    assert.ok(await form.getByRole('button', { name: 'Create ticket' }).isEnabled())
    for (const recipient of ['fixture@example.test', 'alternate@example.test']) {
      if (recipient.startsWith('alternate')) await form.getByLabel('Acknowledge email').fill(recipient)
      await form.getByRole('button', { name: 'Send email' }).click()
      await form.getByText(/Email accepted by the mail server/).waitFor()
      const mail = outbox.at(-1)
      assert.equal(mail.to, recipient)
      assert.equal(mail.from, 'agreements@example.test')
      assert.match(mail.text, /Hello Fixture <Example>,/)
      assert.match(mail.text, /Minimum service charge/)
      assert.match(mail.html, /Hello Fixture &lt;Example&gt;,/)
      assert.ok(!mail.html.includes('<Example>'))
      const url = mail.text.match(/https:\/\/sign\.example\.test\/sign\/#ticket\.([\w-]{43})/)[0]
      assert.ok(mail.html.includes('href="' + url + '"'))
      assert.ok(await form.getByText('Create ticket', { exact: true }).isDisabled())
      assert.equal(await form.getByLabel('Email ID').inputValue(), 'fixture@example.test')
      await form.getByRole('button', { name: 'Cancel request' }).click()
      assert.ok(await form.getByRole('button', { name: 'Create ticket' }).isEnabled())
    }
    assert.equal(outbox.length, initial + 2)
    staff.once('dialog', prompt => prompt.accept())
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    console.log('PASS automatic agreement email, alternate address, greeting, HTML escaping, HTTPS link, unchanged ticket email')
    await staff.goto(origin + '/#tickets')
    await chooseTicketAction(staff, 'OTHER', 'View Tickets')
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await staff.getByText('Advance amount ₹300.25', { exact: true }).waitFor()
    await staff.getByText('Balance amount ₹879.75', { exact: true }).waitFor()
    const unsigned = staff.waitForEvent('download')
    await staff.getByText('Save PDF', { exact: true }).click()
    assert.equal((await unsigned).suggestedFilename(), 'Service-Report-SYNTHETIC.pdf')
    const section = staff.locator('.signature-section')
    await section.locator('summary').click()
    const buttons = () => section.getByRole('button').allTextContents()
    assert.deepEqual(await buttons(), ['Preview Service Report', 'Send Email', 'Sign on Device'])
    await section.getByRole('button', { name: 'Send Email', exact: true }).click()
    await section.getByText('Email Sent', { exact: true }).waitFor()
    const sentReport = outbox.at(-1)
    assert.equal(sentReport.to, 'reports@example.test')
    assert.equal(sentReport.from, 'agreements@example.test')
    assert.match(sentReport.text, /1 to 5 stars/)
    assert.match(sentReport.html, /Minimum service charge/)
    assert.match(sentReport.text, /The amount varies by product/)
    const reportLink = sentReport.text.match(/https:\/\/sign\.example\.test\/sign\/#report\.([\w-]{43})/)[0]
    assert.ok(sentReport.html.includes('href="' + reportLink + '"'))
    assert.deepEqual(await buttons(), ['Preview Service Report', 'Resend Email', 'Revoke Signing Link'])
    const resent = await captureReportEmail(hostPool, staff, section, 'Resend Email')
    assert.notEqual(resent, new URL(reportLink).hash.slice(1))
    const replaced = await fetch(publicOrigin + '/sign/review', post({ token: new URL(reportLink).hash.slice(1) }, publicOrigin))
    assert.equal(replaced.status, 410)
    console.log('PASS email controls, mock outbox and replacement of the previous link')
    const page = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    })
    monitor(page)
    await page.goto(publicOrigin + '/sign/#' + resent)
    await page.getByText('Review Service Report').click()
    await page.locator('canvas').waitFor()
    await page.getByText("Service engineer's recommendation", { exact: true }).waitFor()
    await page.getByText('₹300.25', { exact: true }).waitFor()
    await page.getByText('₹879.75', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, '')
    assert.equal(await page.locator('#sidebar').count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByLabel('Customer full name').fill('Synthetic')
    await page.getByRole('radio', { name: '4 stars' }).check()
    await page.getByRole('button', { name: 'Clear rating' }).click()
    await page.getByRole('radio', { name: '4 stars' }).check()
    await page.getByText('Submit Signature').click()
    assert.ok(await page.getByRole('checkbox').evaluate((el) => !el.validity.valid))
    await page.getByRole('checkbox').check()
    await page.getByText('Submit Signature').click()
    await page.getByText('Draw your signature before submitting.').waitFor()
    const pad = page.locator('canvas')
    await pad.scrollIntoViewIfNeeded()
    const box = await pad.boundingBox()
    const cdp = await page.context().newCDPSession(page)
    for (const [type, x, y] of [
      ['touchStart', 22, 45],
      ['touchMove', 55, 30],
      ['touchMove', 120, 56],
      ['touchEnd'],
    ]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x ? [{ x: box.x + x, y: box.y + y }] : [],
      })
    }
    await page.waitForFunction(
      () => !document.querySelector('canvas + div button').disabled,
    )
    const mark = () => pad.evaluate((node) => node.toDataURL())
    const before = await mark()
    assert.equal(await pad.evaluate(el => getComputedStyle(el).backgroundImage), 'none')
    await checkSigningTerms(page, true)
    assert.equal(await mark(), before)
    assert.equal(await page.getByLabel('Customer full name').inputValue(), 'Synthetic')
    assert.ok(await page.getByRole('radio', { name: '4 stars' }).isChecked())
    assert.ok(await page.getByRole('checkbox').isChecked())
    await page.setViewportSize({ width: 844, height: 390 })
    assert.equal(await mark(), before)
    await page.getByText('Undo', { exact: true }).click()
    assert.notEqual(await mark(), before)
    await pad.scrollIntoViewIfNeeded()
    const point = await pad.boundingBox()
    await page.mouse.move(point.x + 40, point.y + 40)
    await page.mouse.down()
    await page.mouse.move(point.x + 160, point.y + 70, { steps: 12 })
    await page.mouse.up()
    await page.getByText('Submit Signature').click()
    assert.equal(await pad.evaluate(el => getComputedStyle(el).backgroundImage), 'none')
    await page.getByText('Confirm signature').click()
    await page
      .getByText('Thank you. Your service report has been signed successfully.')
      .waitFor()
    await staff.bringToFront()
    await section.getByText('Signed', { exact: true }).waitFor()
    const editorUrl = origin + '/api/tickets/OTHER/report?editor=1'
    const readEditor = async () => (await staff.request.get(editorUrl)).json()
    const remote = await readEditor()
    assert.ok(remote.signatures.customer.strokes.length)
    assert.equal(JSON.stringify(remote.snapshot).includes('strokes'), false)
    const invalid = await staff.request.put(editorUrl, {
      data: { version: remote.version, report: remote.report, snapshot: remote.snapshot,
        role: 'engineer', input: { strokes: [[[0, 0], [901, 400]]] } },
    })
    assert.equal(invalid.status(), 400)
    assert.deepEqual(await readEditor(), remote)
    await staff.getByText(/Customer rating.*4\/5/).waitFor()
    const saved = await staff.request.get(origin + '/api/tickets/OTHER/report')
    assert.deepEqual(await saved.json(), { ...report, rating: 4 })
    const conflict = await staff.request.patch(origin + '/api/tickets/OTHER/report', {
      data: { report, rating: 3 },
    })
    assert.equal(conflict.status(), 409)
    const engineer = staff.locator('.engineer-signature')
    await engineer.locator('summary').click()
    const startEngineer = engineer.getByRole('button', { name: 'Sign on Device' })
    const padDialog = staff.getByRole('dialog', { name: 'Service Engineer E-Signature', exact: true })
    const confirmEngineer = padDialog.getByRole('button', { name: 'Confirm signature' })
    await startEngineer.click()
    await confirmEngineer.click()
    await padDialog.getByRole('alert').waitFor()
    await staff.keyboard.press('Escape')
    await padDialog.waitFor({ state: 'hidden' })
    assert.equal(await engineer.locator('.signature-preview').count(), 0)
    async function signEngineer() {
      await startEngineer.click()
      await padDialog.getByLabel('Add company seal to this signature').check()
      const canvas = padDialog.locator('canvas')
      await canvas.scrollIntoViewIfNeeded()
      const box = await canvas.boundingBox()
      await staff.mouse.move(box.x + 15, box.y + 15)
      await staff.mouse.down()
      await staff.mouse.move(box.x + 100, box.y + 55, { steps: 10 })
      await staff.mouse.up()
      await confirmEngineer.click()
      await engineer.getByRole('img', { name: 'Service engineer signature' }).waitFor()
    }
    await signEngineer()
    assert.equal((await readEditor()).signatures.engineer.sealed, true)
    await engineer.getByText('Clear signature').click()
    await startEngineer.waitFor()
    assert.deepEqual((await readEditor()).signatures.customer, remote.signatures.customer)
    assert.equal(await engineer.locator('.signature-preview').count(), 0)
    assert.equal(await section.locator('.signature-preview').count(), 1)
    await signEngineer()
    const file = staff.waitForEvent('download')
    await staff.getByText('Save PDF', { exact: true }).click()
    const signed = await file
    assert.ok(signed.suggestedFilename().endsWith('.pdf'))
    assert.equal(await section.locator('.signature-preview').count(), 1)
    await staff.evaluate(() => {
      window.revoked = []
      const revoke = URL.revokeObjectURL.bind(URL)
      URL.revokeObjectURL = (url) => {
        window.revoked.push(url)
        revoke(url)
      }
    })
    const temporaryUrls = []
    for (const action of ['Preview Service Report', 'Print']) {
      const popup = staff.waitForEvent('popup')
      await staff.locator('dialog.service-report').getByText(action, { exact: true }).click()
      const viewer = await popup
      await viewer.waitForURL('blob:**', { timeout: 8000, waitUntil: 'commit' })
      temporaryUrls.push(viewer.url())
      assert.ok(
        await staff.evaluate(
          async (url) =>
            (await fetch(url)).headers.get('content-type') === 'application/pdf',
          viewer.url(),
        ),
      )
      await viewer.close()
      assert.equal(await section.locator('.signature-preview').count(), 1)
    }
    const edit = staff.getByLabel("Service engineer's recommendation")
    await edit.fill('edited')
    assert.equal(await engineer.locator('.signature-preview').count(), 0)
    await staff.waitForFunction(
      (urls) => urls.every((url) => window.revoked.includes(url)),
      temporaryUrls,
    )
    await edit.fill('Revised')
    await signEngineer()
    await section.getByText('Sign on Device', { exact: true }).click()
    const device = staff.locator('dialog.device-review')
    await device.getByText('₹879.75', { exact: true }).waitFor()
    await checkSigningTerms(device, true)
    await device.getByLabel('Customer full name').fill('On device example')
    await device.getByRole('radio', { name: '5 stars' }).check()
    await device.getByRole('checkbox').check()
    const localPad = device.locator('canvas')
    await localPad.scrollIntoViewIfNeeded()
    const area = await localPad.boundingBox()
    await staff.mouse.move(area.x + 20, area.y + 24)
    await staff.mouse.down()
    await staff.mouse.move(area.x + 150, area.y + 80, { steps: 10 })
    await staff.mouse.up()
    await device.getByText('Submit Signature').click()
    await device.getByText('Confirm signature').click()
    await section.getByText('Signed', { exact: true }).waitFor()
    await staff.getByText('Report saved', { exact: true }).waitFor()
    const signedState = await readEditor()
    assert.equal(signedState.signatures.customer.name, 'On device example')
    assert.ok(signedState.signatures.engineer.strokes.length)
    assert.equal((await staff.request.put(editorUrl, { data: writes[0] })).status(), 409)
    assert.equal(await engineer.locator('.signature-preview').count(), 1)
    await section.getByText('Signed', { exact: true }).waitFor()
    assert.ok(
      await staff.evaluate(
        () =>
          ![JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((str) =>
            str.includes('On device example'),
          ),
      ),
    )
    await staff.getByText('Back to tickets').click()
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await section.locator('summary').click()
    await section.getByText('On device example').waitFor()
    await engineer.locator('summary').click()
    await engineer.getByText('Signed', { exact: true }).waitFor()
    await staff.reload()
    await chooseTicketAction(staff, 'OTHER', 'View Tickets')
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await section.locator('summary').click()
    await engineer.locator('summary').click()
    await section.getByText('On device example').waitFor()
    await engineer.getByRole('img', { name: 'Service engineer signature' }).waitFor()
    assert.deepEqual(await readEditor(), signedState)
    console.log('PASS both signatures survive reopening and refresh, stale writes refused')
    await section.getByRole('button', { name: 'Clear signature', exact: true }).click()
    await section.getByRole('button', { name: 'Sign on Device' }).waitFor()
    await staff.getByText('Back to tickets').click()
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await section.locator('summary').click()
    await section.getByRole('button', { name: 'Sign on Device' }).waitFor()
    assert.equal(await section.locator('.signature-preview').count(), 0)
    const cleared = await readEditor()
    assert.equal(cleared.signatures.customer, undefined)
    assert.deepEqual(cleared.signatures.engineer, signedState.signatures.engineer)
    assert.deepEqual(cleared.report, signedState.report)
    console.log('PASS clearing customer signature preserves engineer signature, rating and report after reopening')
    await edit.fill('Review')
    await staff.getByText('Save Report', { exact: true }).click()
    await staff.getByText('Report saved', { exact: true }).waitFor()
    assert.equal((await readEditor()).signatures, undefined)
    await staff.getByText(/Customer rating.*5\/5/).waitFor()
    const second = await captureReportEmail(hostPool, staff, section)
    await staff.reload()
    await staff.locator('.results article').first().waitFor()
    const res = await fetch(
      publicOrigin + '/sign/review',
      post({ token: second }, publicOrigin),
    )
    assert.equal(res.status, 200)

    await chooseTicketAction(staff, 'OTHER', 'View Tickets')
    await staff.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    await section.locator('summary').click()
    await section.getByText('Viewed', { exact: true }).waitFor()
    const correctionToken = second
    const localCustomer = await browser.newPage()
    monitor(localCustomer)
    await localCustomer.goto(publicOrigin + '/sign/#' + correctionToken)
    await localCustomer.getByText('Review Service Report').click()
    await localCustomer.getByText('Request Correction').click()
    await localCustomer.getByLabel('Correction reason').fill('Check test details')
    await localCustomer.getByText('Submit request').click()
    await localCustomer.getByText(/Your correction request has been submitted/).waitFor()
    await section.getByText('Check test details').waitFor()
    assert.equal(await section.getByText('Sign on Device').count(), 0)
    console.log('PASS expiry, signing page and live correction')
    assert.deepEqual(errors, [])
    console.log(
      'PASS mobile touch, resize, undo, mouse, confirmation, temporary PDF, local drawing, edit, close, reload and ordinary Save Report',
    )
  } finally {
    await browser.close()
  }
}
