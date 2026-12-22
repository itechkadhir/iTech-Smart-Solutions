import { chooseTicketAction } from './ticketMenu.mjs'
import { approve, approveOnDevice, captureReportEmail } from './agreements.mjs'
import assert from 'node:assert/strict'
import { liveTransfers } from '../../backend/signing/store.js'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import { startPortal } from '../portal.mjs'
import { freePort, grantTeamTables, stage } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { publicSite } from '../../backend/signing/public.js'
import { emailAttempts, staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { emailReady, message, sendEmail } from '../../backend/signing/mail.js'

const post = (body, origin, extra = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', origin, ...extra },
  body: JSON.stringify(body),
})
const report = {
  serial: 'SYNTHETIC',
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

async function checkDelivery() {
  let now = 0
  const deliver = emailAttempts(() => now)
  const res = new Map()
  let verified = 0
  const send = (mail, verify = () => verified++) => deliver(res, 'fixture@example.test', mail, verify)
  await assert.rejects(send(() => { throw { rejected: true } }), /rejected/)
  const first = res.get('X-Mail-Attempt')
  assert.equal(res.get('Retry-After'), '10')
  now += 9000
  await assert.rejects(send(() => assert.fail()), /Retry in 1 second/)
  assert.equal(res.get('X-Mail-Attempt'), first)
  now += 1000
  await assert.rejects(send(() => { throw Error('timeout') }), /unknown/)
  assert.notEqual(res.get('X-Mail-Attempt'), first)
  assert.equal(verified, 1)
  assert.equal(res.get('Retry-After'), '60')
  now += 60000
  const slow = Promise.withResolvers()
  const pending = send(() => slow.promise)
  await assert.rejects(send(() => assert.fail()), /in progress/)
  slow.resolve()
  await pending
  assert.equal(verified, 2)
  await assert.rejects(send(() => assert.fail()), /Delivery is not confirmed/)
  now += 60000
  await assert.rejects(send(() => {}, () => { throw Error('expired') }), /no longer available/)
  console.log('PASS rejection, retry interval, uncertain acceptance, delayed send and link expiry')
}
await checkDelivery()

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
  })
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
      email: id === 'OTHER' ? 'reports@example.test' : id + '@example.test',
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
    const signedTicket = await history.json()
    assert.deepEqual(signedTicket.creationSignature, [[[10, 40], [70, 90]]])
    assert.equal(signedTicket.originalSummary.name, ticket.name)
    assert.ok(signedTicket.originalSummary.terms.length)
    assert.ok(!('originalSummary' in await (await fetch(detail)).json()))
    assert.ok(!('creationSignature' in await (await fetch(detail)).json()))
    const [signed] = await admin.execute(
      'SELECT signedAt, consentVersion FROM ticket_signatures WHERE ticketId = ?', [id],
    )
    assert.equal(signed.length, 1)
    assert.ok(signed[0].signedAt)
    assert.equal(signed[0].consentVersion, 2)
    console.log('PASS ticket agreement, stored drawing, draft integrity and concurrent single use')
    const url = api + 'tickets/' + id + '/report'
    if (id === 'DEVICE') return url // Sign an unsaved report including a new product.
    const version = (await fetch(url)).headers.get('X-Record-Version')
    const result = await fetch(url, {
      ...post(report, app.origin, { 'X-Record-Version': version }),
      method: 'PUT',
    })
    assert.ok(result.ok)
    return url
  }
  const url = await create('TEST-1')
  await create('OTHER')
  await create('DEVICE')
  const raceUrl = await create('RACE')
  await admin.query("UPDATE tickets SET name='Another customer' WHERE id='OTHER'")
  const reassigned = await fetch(api + 'tickets/OTHER?view=history')
  const reassignedTicket = await reassigned.json()
  assert.ok(!('creationSignature' in reassignedTicket))
  assert.ok(!('originalSummary' in reassignedTicket))
  const search = await fetch(api + 'tickets/search', post({ paged: true }, app.origin))
  assert.equal(search.status, 200)
  const { rows } = await search.json()
  assert.equal(rows.find(row => row.id === 'TEST-1').approved, true)
  assert.equal(rows.find(row => row.id === 'OTHER').approved, false)
  assert.doesNotMatch(JSON.stringify(rows), /approvalHash|customerHash|strokes|creationSignature|originalSummary/)
  console.log('PASS history flags match current customers without returning signature data')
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
  const generate = async (send = staff, ticketId = 'TEST-1') => {
    return readSigningStream(await send('generate', { ticketId }))
  }
  async function readSigningStream(res) {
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
  const version = (await fetch(url)).headers.get('X-Record-Version')
  const signDevice = (signature, reviewed = body.snapshot) => fetch(url, {
    ...post({ report, signature, reviewed }, app.origin, { 'X-Record-Version': version }),
    method: 'PATCH',
  })
  assert.equal((await signDevice({ ...ink, consent: false })).status, 400)
  assert.equal((await signDevice({ ...ink, strokes: [] })).status, 400)
  assert.equal((await signDevice(ink, { ...body.snapshot, amounts: {} })).status, 409)
  assert.deepEqual(await existing(), original)
  console.log('PASS rejected missing device consent, empty strokes and changed review without writing')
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
  const interrupted = await generate()
  await publicCall('review', interrupted.token)
  await interrupted.read()
  const pending = publicCall('sign', interrupted.token, { ...ink, rating: 2 })
  const handoff = await interrupted.read()
  assert.equal(handoff.input.rating, 2)
  assert.equal((await staff('revoke', { id: interrupted.id })).status, 204)
  assert.equal((await pending).status, 409)
  assert.equal((await staff('ack', { id: interrupted.id, nonce: handoff.nonce })).status, 410)
  assert.deepEqual(await existing(), original)
  console.log('PASS interrupted transfer leaves rating unchanged')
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
  const raceVersion = (await fetch(raceUrl)).headers.get('X-Record-Version')
  const old = await generate(staff, 'RACE')
  const live = await generate(staff, 'RACE')
  assert.equal((await publicCall('review', old.token)).status, 410)
  await publicCall('review', live.token)
  await live.read()
  const results = Promise.all([1, 2, 3].map(() => publicCall('sign', live.token, ink)))
  const event = await live.read()
  assert.deepEqual(event.input.strokes, ink.strokes)
  assert.equal((await staff('ack', { id: live.id, nonce: event.nonce, version: raceVersion })).status, 204)
  assert.deepEqual((await results).map((r) => r.status).sort(), [200, 410, 410])
  assert.equal((await publicCall('review', live.token)).status, 410)
  const locked = await fetch(raceUrl)
  const sealed = await locked.json()
  assert.deepEqual(sealed.signed.strokes, ink.strokes)
  assert.equal(sealed.signed.name, ink.name)
  assert.equal(sealed.signed.remarks, ink.remarks)
  assert.equal(sealed.signed.snapshot.ticket.id, 'RACE')
  assert.ok(sealed.signed.signedAt.endsWith(' UTC'))
  assert.ok(sealed.signed.consent.includes('save it'))
  assert.equal(sealed.rating, undefined)
  assert.equal((await staff('generate', { ticketId: 'RACE' })).status, 410)
  for (const version of [raceVersion, locked.headers.get('X-Record-Version')]) {
    const overwrite = await fetch(raceUrl, {
      ...post({ ...report, charges: '10' }, app.origin, { 'X-Record-Version': version }),
      method: 'PUT',
    })
    assert.equal(overwrite.status, 409)
  }
  const readAgain = () => fetch(restarted.origin + '/api/tickets/RACE/report').then(r => r.json())
  await admin.query("UPDATE tickets SET name='Edited', issue='New', advanceAmount=1 WHERE id='RACE'")
  assert.deepEqual(await readAgain(), sealed)
  await admin.query("UPDATE tickets SET name='Example Company', issue='Test issue', advanceAmount=300.25 WHERE id='RACE'")
  assert.deepEqual(await readAgain(), sealed)
  console.log('PASS single-use signature without rating, locked against stale and current writes, frozen after ticket edits')
  const port = await freePort()
  const proxy = await startPortal(app.origin, { port })
  try {
    config.SIGNING_STAFF_ORIGIN = 'http://127.0.0.1:' + port
    Object.assign(config, {
      REPORT_EMAIL_ENABLED: 'true',
      AGREEMENT_SMTP_USER: 'agreements@example.test',
      AGREEMENT_SMTP_PASS: 'test-only',
      AGREEMENT_SMTP_HOST: 'smtp.invalid',
    })
    await browserFlow(config.SIGNING_STAFF_ORIGIN, customer.origin, outbox)
  } finally {
    await proxy.close()
  }
  const after = await existing()
  for (const [id, name, rating] of [['OTHER', 'Synthetic', 4], ['DEVICE', 'On device example', 5], ['RACE', ink.name]]) {
    const rated = after[2].rows.find(row => row.ticketId === id)
    const details = typeof rated.details === 'string' ? JSON.parse(rated.details) : rated.details
    assert.equal(details.rating, rating)
    assert.equal(details.signed.name, name)
    assert.ok(details.signed.strokes.length)
    assert.equal(details.signed.snapshot.ticket.id, id)
    assert.equal(details.signed.snapshot.amounts.balance, '₹879.75')
    assert.ok(details.signed.snapshot.terms.length)
    const previous = original[2].rows.find(row => row.ticketId === id)
    if (id === 'DEVICE') {
      assert.equal(previous, undefined)
      assert.equal(details.signed.snapshot.amounts.lines[0].name, 'Spare cable')
      assert.equal(details.signed.snapshot.amounts.lines[0].quantity, 2)
      after[2].rows = after[2].rows.filter(row => row !== rated)
    } else {
      Object.assign(previous, { details: rated.details, updatedAt: rated.updatedAt })
    }
  }
  assert.deepEqual(after, original)
  console.log('PASS only the signed reports changed. Ticket signatures and status stayed intact')
  // The shared HTTPS listener should admit only explicitly emailed reports.
  const local = { PUBLIC_APP_URL: customer.origin, SIGNING_LOCAL_ONLY: 'true' }
  const shared = liveTransfers(hostPool, {
    ...signingConfig(local),
    agreementOrigin: () => env.PUBLIC_APP_URL,
  })
  const settings = { ...config, ...local, AGREEMENT_PUBLIC_URL: env.PUBLIC_APP_URL }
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
  const attempts = await Promise.all([signDevice(ink), signDevice(ink)])
  assert.deepEqual(attempts.map(r => r.status).sort(), [204, 409])
  const savedDevice = await (await fetch(url)).json()
  assert.deepEqual(savedDevice.signed.snapshot, body.snapshot)
  assert.deepEqual(savedDevice.signed.strokes, ink.strokes)
  console.log('PASS simultaneous device submissions save exactly one reviewed report')
  const remote = await serve(origin => publicSite({
    customer: (action, token, input) => shared.customer(action, token, input, true),
  }, { origin }))
  await laterApproval(portal.origin, remote.origin, send, outbox, admin, readSigningStream)
  await signAfterClosing(portal.origin, remote.origin, outbox)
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

async function browserFlow(origin, publicOrigin, outbox) {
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
    let ratedReceipt
    staff.on('request', request => {
      if (request.url().endsWith('/signatures/ack') && request.postDataJSON()?.version) {
        ratedReceipt = request.postDataJSON()
      }
    })
    const writes = []
    staff.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().endsWith('/report')) writes.push(r.postDataJSON())
    })
    await staff.goto(origin + '/#new-ticket')
    const form = staff.locator('dialog.new-ticket')
    await form.getByLabel('Customer name').fill('Fixture <Example>')
    const initial = outbox.length
    assert.equal(await form.locator('.ticket-agreement').count(), 0)
    await form.getByLabel('Service request', { exact: true }).check()
    await approveOnDevice(staff, form)
    assert.equal(outbox.length, initial)
    await form.getByLabel('Email ID').fill('fixture@example.test')
    assert.ok(await form.getByRole('button', { name: 'Create ticket' }).isEnabled())
    await form.getByText('Not approved', { exact: true }).waitFor()
    for (const recipient of ['fixture@example.test', 'alternate@example.test']) {
      if (recipient.startsWith('alternate')) await form.getByLabel('Agreement email').fill(recipient)
      await form.getByRole('button', { name: 'Send email' }).click()
      await form.getByText(/Email accepted by the mail server/).waitFor()
      const mail = outbox.at(-1)
      assert.equal(mail.to, recipient)
      assert.equal(mail.from, 'agreements@example.test')
      assert.match(mail.text, /Hello Fixture <Example>,/)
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
    staff.once('dialog', dialog => dialog.accept())
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    console.log('PASS automatic agreement email, alternate address, greeting, HTML escaping, HTTPS link, unchanged ticket email')
    await staff.goto(origin + '/#tickets')
    await chooseTicketAction(staff, 'OTHER', 'View Tickets')
    await staff.locator('[data-field=approval]').getByText('Approved', { exact: true }).waitFor()
    await staff.locator('.report-button').first().click()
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
    await section.getByText(/Accepted by the mail server/).waitFor()
    const sentReport = outbox.at(-1)
    assert.equal(sentReport.to, 'reports@example.test')
    assert.equal(sentReport.from, 'agreements@example.test')
    assert.match(sentReport.text, /1 to 5 stars/)
    const reportLink = sentReport.text.match(/https:\/\/sign\.example\.test\/sign\/#([\w-]{43})/)[0]
    assert.ok(sentReport.html.includes('href="' + reportLink + '"'))
    assert.deepEqual(await buttons(), ['Preview Service Report', 'Resend Email', 'Revoke Signing Link'])
    const resent = await captureReportEmail(staff, section, 'Resend Email')
    assert.equal(resent, new URL(reportLink).hash.slice(1))
    console.log('PASS email-only report controls, mock outbox and resend using the same link')
    const page = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    })
    monitor(page)
    await page.goto(publicOrigin + '/sign/' + new URL(reportLink).hash)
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
    await page.getByText('Confirm signature').click()
    await page
      .getByText('Thank you. Your service report has been signed successfully.')
      .waitFor()
    await staff.bringToFront()
    await section.getByText('Signed', { exact: true }).waitFor()
    await staff.getByText(/Customer rating.*4\/5/).waitFor()
    const saved = await staff.request.get(origin + '/api/tickets/OTHER/report')
    const { signed: remote, ...fields } = await saved.json()
    assert.deepEqual(fields, { ...report, rating: 4 })
    assert.equal(remote.name, 'Synthetic')
    assert.ok(remote.strokes.length)
    assert.equal(remote.snapshot.ticket.id, 'OTHER')
    assert.deepEqual(await buttons(), ['Preview Service Report'])
    assert.ok(ratedReceipt)
    const replay = await staff.request.post(origin + '/api/signatures/ack', {
      headers: { 'X-Signing-Intent': 'staff', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      data: ratedReceipt,
    })
    assert.equal(replay.status(), 204)
    assert.equal(replay.headers()['x-record-version'], saved.headers()['x-record-version'])
    console.log('PASS rated acknowledgement replay returns the same report version')
    const conflict = await staff.request.patch(origin + '/api/tickets/OTHER/report', {
      headers: { 'X-Record-Version': saved.headers()['x-record-version'] },
      data: { report, rating: 3 },
    })
    assert.equal(conflict.status(), 409)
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
      await staff.getByText(action, { exact: true }).click()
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
    assert.ok(await edit.isDisabled())
    assert.ok(await staff.getByRole('button', { name: 'Save Report', exact: true }).isDisabled())
    await staff.getByText('Back to tickets').click()
    await staff.waitForFunction(
      (urls) => urls.every((url) => window.revoked.includes(url)),
      temporaryUrls,
    )
    await staff.reload()
    await chooseTicketAction(staff, 'OTHER', 'View Tickets')
    await staff.locator('[data-field=approval]').getByText('Approved', { exact: true }).waitFor()
    await staff.locator('.report-button').first().click()
    await section.locator('summary').click()
    await section.getByText('Synthetic', { exact: true }).waitFor()
    assert.ok(await edit.isDisabled())
    await staff.reload()
    await chooseTicketAction(staff, 'DEVICE', 'View Tickets')
    await staff.locator('.report-button').first().click()
    await edit.fill('Reviewed on device')
    await staff.getByLabel('Charges (₹)', { exact: true }).fill('1000')
    await staff.getByRole('button', { name: 'Add Product', exact: true }).click()
    const added = staff.getByRole('group', { name: 'Additional product' })
    await added.getByLabel('Product Name').fill('Spare cable')
    await added.getByLabel('Quantity').fill('2')
    await added.getByLabel('Unit price (₹)', { exact: true }).fill('90')
    await section.locator('summary').click()
    await section.getByText('Sign on Device', { exact: true }).click()
    const device = staff.locator('dialog.device-review')
    await device.getByText('Spare cable', { exact: true }).waitFor()
    await device.getByText('₹879.75', { exact: true }).waitFor()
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
    await staff.getByText('Signed report · Locked', { exact: true }).waitFor()
    assert.equal(await edit.inputValue(), 'Reviewed on device')
    assert.ok(await edit.isDisabled())
    assert.deepEqual(writes, [])
    assert.ok(
      await staff.evaluate(
        () =>
          ![JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((str) =>
            str.includes('On device example'),
          ),
      ),
    )
    await staff.getByText('Back to tickets').click()
    await staff.locator('.report-button').first().click()
    await section.locator('summary').click()
    await section.locator('.signature-preview').waitFor()
    assert.equal(await edit.inputValue(), 'Reviewed on device')
    assert.ok(await edit.isDisabled())
    assert.equal(await section.getByText('Sign on Device').count(), 0)
    assert.ok(await added.getByLabel('Quantity').isDisabled())
    assert.equal(await added.getByLabel('Product Name').inputValue(), 'Spare cable')
    await staff.getByText(/Customer rating.*5\/5/).waitFor()
    await staff.reload()
    await chooseTicketAction(staff, 'TEST-1', 'View Tickets')
    await staff.locator('.report-button').first().click()
    await section.locator('summary').click()
    const second = await captureReportEmail(staff, section)
    await staff.reload()
    await staff.locator('.results article').first().waitFor()
    const res = await fetch(
      publicOrigin + '/sign/review',
      post({ token: second }, publicOrigin),
    )
    assert.equal(res.status, 410)

    await chooseTicketAction(staff, 'TEST-1', 'View Tickets')
    await staff.locator('.report-button').first().click()
    await section.locator('summary').click()
    const correctionToken = await captureReportEmail(staff, section)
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
      'PASS mobile touch, resize, undo, mouse, confirmation, signed PDF, device autosave, locked edits, close and reload',
    )
  } finally {
    await browser.close()
  }
}

async function laterApproval(origin, customerOrigin, send, outbox, admin, readSigningStream) {
  const tickets = origin + '/api/tickets'
  const history = id => fetch(tickets + '/' + id + '?view=history').then(r => r.json())
  const target = ticket => ({ id: ticket.id, version: ticket.editVersion, generation: ticket.generation })
  for (const requestType of ['Product sales', 'Project', 'AMC', 'Warranty']) {
    const draft = {
      id: 'UNSIGNED-' + requestType.replace(' ', '-'), requestType,
      products: [{ product: 'Device', quantity: 1, serials: ['ABC'] }],
    }
    const create = body => fetch(tickets, post(body, origin))
    assert.equal((await create({ ...draft, agreement: 'X'.repeat(43) })).status, 403)
    assert.equal((await create(draft)).status, 201)
    const existing = target(await history(draft.id))
    for (const method of [{ device: true }, { recipient: 'fixture@example.test' }]) {
      assert.equal((await send('agreement', { draft, ...method })).status, 409)
      assert.equal((await send('agreement', { existing, ...method })).status, 409)
    }
    assert.ok(!(await history(draft.id)).creationSignature)
  }
  console.log('PASS non-service ticket approvals blocked for drafts and saved tickets')
  const draft = { id: 'LATE-CHANGED', name: 'Example', issue: 'Original' }
  assert.equal((await fetch(tickets, post(draft, origin))).status, 201)
  const existing = target(await history(draft.id))
  assert.equal((await send('agreement', { existing, draft })).status, 400)
  const request = await readSigningStream(await send('agreement', { existing, device: true }))
  const submitted = send('agreement-device', { id: request.id, action: 'sign', input: ink })
  const handoff = await request.read()
  assert.equal(handoff.type, 'agreement')
  const changed = await fetch(tickets + '/' + draft.id, {
    ...post({ status: 'Pending' }, origin, { 'X-Record-Version': existing.version }),
    method: 'PATCH',
  })
  assert.equal(changed.status, 200)
  assert.equal((await send('ack', { id: request.id, nonce: handoff.nonce })).status, 409)
  assert.equal((await submitted).status, 409)
  assert.equal((await send('agreement', { existing, device: true })).status, 409)
  assert.ok(!(await history(draft.id)).creationSignature)
  console.log('PASS saved ticket changes before acknowledgement prevent stale approval')

  const current = target(await history(draft.id))
  async function emailLink(recipient) {
    const link = await readSigningStream(await send('agreement', { existing: current, recipient }))
    assert.equal((await send('agreement-email', { id: link.id, token: link.token })).status, 204)
    return link
  }
  const reviewLink = token => fetch(customerOrigin + '/sign/review', post({ token }, customerOrigin))
  const replaced = await emailLink('replace@example.test')
  const stale = await emailLink('updated@example.test')
  assert.equal((await reviewLink(replaced.token)).status, 410)
  assert.equal((await reviewLink(stale.token)).status, 200)
  const edit = await fetch(tickets + '/' + draft.id, {
    ...post({ status: 'Completed' }, origin, { 'X-Record-Version': current.version }),
    method: 'PATCH',
  })
  assert.equal(edit.status, 200)
  assert.equal((await fetch(customerOrigin + '/sign/sign', post({ token: stale.token, ...ink }, customerOrigin))).status, 410)
  assert.ok(!(await history(draft.id)).creationSignature)
  assert.equal((await send('revoke', { id: stale.id })).status, 204)
  console.log('PASS replaced email and changed saved ticket reject approval')

  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    for (const [id, width] of [['LATE-DEVICE', 390], ['LATE-MAIL', 1280], ['LATE-CLOSED', 390]]) {
      const closed = id === 'LATE-CLOSED'
      const device = id === 'LATE-DEVICE'
      const draft = {
        id, name: 'Example ' + id, email: device ? '' : id + '@example.test',
        issue: 'Review the saved job', requestType: 'Service request', approximateServiceCharge: '450',
        advanceAmount: '50', promisedAt: '2027-02-01T12:30:00.000Z', department: 'Private field',
        product: 'Cable',
      }
      assert.equal((await fetch(tickets, post(draft, origin))).status, 201)
      const before = await history(id)
      const page = await browser.newPage({ viewport: { width, height: 820 } })
      page.setDefaultTimeout(8000)
      await page.goto(origin + '/#tickets')
      const list = page.locator('.results')
      const meta = list.locator('.row-meta').filter({ has: page.getByText(id, { exact: true }) })
      for (const view of ['List view', 'Grid view']) {
        await list.getByLabel(view).click()
        await meta.getByText('Not approved', { exact: true }).waitFor()
        assert.ok(await meta.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      }
      await chooseTicketAction(page, id, 'View Tickets')
      const info = page.locator('.history-info')
      const controls = info.getByRole('region', { name: 'Request customer approval' })
      await controls.waitFor()
      assert.ok(await controls.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.equal(await controls.getByLabel('Agreement email').inputValue(), draft.email)
      const open = controls.getByRole('button', { name: 'Sign on Device' })
      const deviceDialog = page.locator('dialog.device-review')
      let signer = page
      let review = deviceDialog
      let token
      if (device) {
        await open.click()
        await deviceDialog.getByText('Request Correction').click()
        await deviceDialog.getByLabel('Correction reason').fill('Check the job')
        await deviceDialog.getByText('Submit request').click()
        await controls.getByText(/Correction requested.*Check the job/).waitFor()
        assert.deepEqual(await history(id), before)
        await open.click()
      } else {
        const email = controls.getByRole('button', { name: 'Send email', exact: true })
        await email.click()
        await controls.getByText(/Email accepted/).waitFor()
        assert.equal(outbox.at(-1).to, draft.email)
        const link = () => outbox.at(-1).text.match(/\/sign\/#approval\.([\w-]{43})/)[1]
        const previous = link()
        await controls.getByText(/You can close View Tickets/).waitFor()
        if (closed) {
          await page.getByRole('button', { name: 'Close history' }).click()
          await controls.waitFor({ state: 'detached' })
          const submitCorrection = (action, fields = {}) => fetch(customerOrigin + '/sign/' + action,
            post({ token: previous, ...fields }, customerOrigin))
          assert.equal((await submitCorrection('review')).status, 200)
          assert.equal((await submitCorrection('correct', { reason: 'Please check the price' })).status, 200)
          assert.equal((await submitCorrection('sign', ink)).status, 410)
          await chooseTicketAction(page, id, 'View Tickets')
          await controls.getByText(/Correction requested.*Please check the price/).waitFor()
        } else {
          await controls.getByText('Cancel request').click()
        }
        const alternate = id + '-alternate@example.test'
        await controls.getByLabel('Agreement email').fill(alternate)
        await email.click()
        await controls.getByText(/Email accepted/).waitFor()
        assert.equal(outbox.at(-1).to, alternate)
        assert.doesNotMatch(outbox.at(-1).text, /technician closes the request/)
        if (closed) {
          await page.getByRole('button', { name: 'Close history' }).click()
          await controls.waitFor({ state: 'detached' })
          await page.goto('about:blank')
        }
        assert.match(outbox.at(-1).text, /saved service ticket/)
        token = link()
        const expired = await fetch(customerOrigin + '/sign/review', post({ token: previous }, customerOrigin))
        assert.equal(expired.status, 410)
        signer = await browser.newPage({ viewport: { width: 390, height: 844 } })
        signer.setDefaultTimeout(8000)
        await signer.goto(customerOrigin + '/sign/#approval.' + token)
        await signer.getByText('Review ticket', { exact: true }).click()
        review = signer.locator('.signing-page')
      }
      await review.getByText(id, { exact: true }).waitFor()
      await review.getByText(draft.issue, { exact: true }).waitFor()
      await review.getByText('450.00', { exact: true }).waitFor()
      assert.doesNotMatch(await review.innerText(), /Private field|can now create/)
      await review.getByLabel('Customer full name').fill('Synthetic customer')
      await review.getByRole('checkbox', { name: /approve this ticket/ }).check()
      const pad = review.locator('canvas')
      await pad.scrollIntoViewIfNeeded()
      const box = await pad.boundingBox()
      await signer.mouse.move(box.x + 20, box.y + 12)
      await signer.mouse.down()
      await signer.mouse.move(box.x + 110, box.y + 54, { steps: 10 })
      await signer.mouse.up()
      await review.getByText('Submit Signature').click()
      await review.getByText('Confirm signature').click()
      if (!device) {
        await review.getByText(/Your ticket approval has been saved/).waitFor()
        assert.equal((await fetch(customerOrigin + '/sign/review', post({ token }, customerOrigin))).status, 410)
        await signer.close()
      }
      if (closed) {
        await page.goto(origin + '/#tickets')
        await chooseTicketAction(page, id, 'View Tickets')
      }
      await info.getByText('Approved', { exact: true }).waitFor()
      await meta.getByText('Approved', { exact: true }).waitFor()
      assert.equal(await controls.count(), 0)
      await page.reload()
      await chooseTicketAction(page, id, 'View Tickets')
      await info.getByRole('img', { name: 'Ticket approval signature' }).waitFor()
      await meta.getByText('Approved', { exact: true }).waitFor()
      assert.equal(await controls.count(), 0)
      const { creationSignature, originalSummary, ...after } = await history(id)
      assert.deepEqual(after, before)
      assert.ok(creationSignature.length)
      assert.equal(originalSummary.ticketId, id)
      assert.ok(originalSummary.terms.length)
      assert.equal((await send('agreement', { existing: target(before), device: true })).status, 409)
      const [rows] = await admin.execute('SELECT consentVersion, creationKey FROM ticket_signatures WHERE ticketId=?', [id])
      assert.deepEqual(rows, [{ consentVersion: 3, creationKey: null }])
      console.log('PASS saved approval, no ticket changes, no second signature, reload', id)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}

async function signAfterClosing(origin, customerOrigin, outbox) {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    for (const mode of ['correct', 'edit', 'sign']) {
      const id = 'REPORT-' + mode
      const tickets = origin + '/api/tickets'
      const job = tickets + '/' + id
      const path = job + '/report'
      const email = id + '@example.test'
      const draft = { id, name: id, email, issue: 'Test after closing', requestType: 'Project' }
      assert.equal((await fetch(tickets, post(draft, origin))).status, 201)
      const before = await fetch(job + '?view=history').then(r => r.json())
      const save = async data => fetch(path, {
        ...post(data, origin, { 'X-Record-Version': (await fetch(path)).headers.get('X-Record-Version') }),
        method: 'PUT',
      })
      assert.equal((await save(report)).status, 204)
      const staff = await browser.newPage()
      staff.setDefaultTimeout(8000)
      const section = staff.locator('.signature-section')
      async function showReport() {
        await staff.goto(origin + '/#tickets')
        await chooseTicketAction(staff, id, 'View Tickets')
        await staff.locator('.report-button').first().click()
        await section.locator('summary').click()
      }
      await showReport()
      await section.getByRole('button', { name: 'Send Email', exact: true }).click()
      await section.getByText(/Accepted by the mail server/).waitFor()
      await section.getByText(/You can close this report/).waitFor()
      const sent = outbox.at(-1)
      assert.equal(sent.to, email)
      assert.doesNotMatch(sent.text, /technician has this report open/)
      const token = sent.text.match(/\/sign\/#([\w-]{43})/)[1]
      const call = (action, input = {}) => fetch(customerOrigin + '/sign/' + action,
        post({ token, ...input }, customerOrigin))
      await staff.getByRole('button', { name: 'Back to tickets' }).click()
      await section.waitFor({ state: 'detached' })
      await staff.goto('about:blank')
      if (mode === 'sign') {
        const customer = await browser.newPage({ viewport: { width: 390, height: 844 } })
        customer.setDefaultTimeout(8000)
        await customer.goto(customerOrigin + '/sign/#' + token)
        await customer.getByText('Review Service Report').click()
        await customer.getByText(draft.issue, { exact: true }).waitFor()
        await customer.getByLabel('Customer full name').fill('Later signer')
        await customer.getByRole('radio', { name: '5 stars' }).check()
        await customer.getByRole('checkbox').check()
        const pad = customer.locator('canvas')
        await pad.scrollIntoViewIfNeeded()
        const point = await pad.boundingBox()
        await customer.mouse.move(point.x + 20, point.y + 18)
        await customer.mouse.down()
        await customer.mouse.move(point.x + 125, point.y + 58, { steps: 10 })
        await customer.mouse.up()
        await customer.getByText('Submit Signature').click()
        await customer.getByText('Confirm signature').click()
        await customer.getByText(/Your service report has been signed successfully/).waitFor()
        await customer.close()
        await showReport()
        await staff.getByText(/Signed report · Locked/).waitFor()
        await staff.getByText(/Customer rating.*5\/5/).waitFor()
        await section.getByText('Later signer').waitFor()
        const saved = await fetch(path).then(r => r.json())
        assert.equal(saved.signed.snapshot.ticket.id, id)
        assert.equal(saved.signed.snapshot.report.action, report.action)
        assert.ok(saved.signed.strokes.length)
        assert.equal((await save(report)).status, 409)
      } else {
        assert.equal((await call('review')).status, 200)
        if (mode === 'correct') {
          assert.equal((await call('correct', { reason: 'Review parts' })).status, 200)
          await showReport()
          await section.getByText('Review parts').waitFor()
          assert.deepEqual(await fetch(path).then(r => r.json()), report)
        } else {
          assert.equal((await save({ ...report, charges: '513' })).status, 204)
          assert.equal((await fetch(path).then(r => r.json())).signed, undefined)
        }
      }
      assert.equal((await call('sign', ink)).status, 410)
      assert.deepEqual(await fetch(job + '?view=history').then(r => r.json()), before)
      await staff.close()
      console.log('PASS emailed report after closing staff page, unchanged ticket and single use', mode)
    }
  } finally {
    await browser.close()
  }
}
