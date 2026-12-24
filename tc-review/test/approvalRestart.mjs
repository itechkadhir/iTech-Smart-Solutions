import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { migrateService } from '../../backend/migrate.js'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { serve, stage } from './stage.mjs'

// A new process on each boot. Only the isolated MariaDB and mock mailbox survive.
if (process.argv[2] === 'child') {
  const [{ dir, testHost }] = await once(process, 'message')
  assert.equal(testHost.database, 'synthetic')
  const mysql = createRequire(new URL('../../backend/package.json', import.meta.url))('mysql2/promise')
  const pool = mysql.createPool(testHost)
  const { createHost } = await import(pathToFileURL(join(dir, 'backend/team.mjs')))
  const settings = {
    PUBLIC_APP_URL: 'http://127.0.0.1:3012',
    SIGNING_LOCAL_ONLY: 'true',
    AGREEMENT_PUBLIC_URL: 'https://sign.example.test',
    REPORT_EMAIL_ENABLED: 'true',
    AGREEMENT_SMTP_HOST: 'smtp.invalid',
    AGREEMENT_SMTP_USER: 'staff@example.test',
    AGREEMENT_SMTP_PASS: 'test-only',
  }
  const transfers = liveTransfers(pool, {
    ...signingConfig(settings), agreementOrigin: () => settings.AGREEMENT_PUBLIC_URL,
  })
  const customer = await serve(origin => publicSite({
    customer: (action, token, input) => transfers.customer(action, token, input, true),
  }, { origin }), dir)
  const capture = async (_, target, url) => {
    const prefix = settings.AGREEMENT_PUBLIC_URL + '/sign/#' + (target.agreement ? 'approval.' : '')
    assert.ok(url.startsWith(prefix))
    process.send({ token: url.slice(prefix.length) })
  }
  const app = await serve(origin => createHost(pool, {
    port: new URL(origin).port,
    signatures: staffRoutes(transfers, { ...settings, SIGNING_STAFF_ORIGIN: origin }, capture),
  }), dir)
  process.send({ app: app.origin, customer: customer.origin })
  process.on('disconnect', () => process.exit())
} else {
  await stage(testRestart)
}

async function testRestart({ dir, testHost, admin }) {
  await migrateService(admin)
  let child, app, customer
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
  const receive = async () => (await once(child, 'message', { signal: AbortSignal.timeout(15000) }))[0]
  async function boot() {
    await stop()
    child = fork(fileURLToPath(import.meta.url), ['child'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    child.send({ dir, testHost })
    const ready = await receive()
    app = ready.app
    customer = ready.customer
  }
  const post = (origin, route, body, extra = {}) => fetch(origin + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...extra },
    body: JSON.stringify(body),
  })
  const send = (action, body) => post(app, '/api/signatures/' + action, body,
    { 'Sec-Fetch-Site': 'same-origin', 'X-Signing-Intent': 'staff' })
  const call = ({ token }, action = 'review', data = {}) => post(customer, '/sign/' + action, { token, ...data })
  const submit = (link, data = {}) => call(link, 'sign', {
    ...data,
    name: 'Test Signer', consent: true, strokes: [[[30, 100], [280, 35], [50, 160], [320, 122]]],
  })
  async function issue(id, existing) {
    const recipient = id + '@example.test'
    const draft = { id, name: 'Example', email: recipient, requestType: 'Service request',
      issue: 'No power', ...(id === 'EMPTY' ? {} : {
        date: '2027-01-12T06:00:00.000Z', promisedAt: '2027-01-12T06:30:00.000Z', approximateServiceCharge: '123.45', advanceAmount: '10',
        products: [
          { product: 'Laptop', quantity: 2, brand: 'Example', model: 'Test', problem: 'No power' },
          { product: 'Dock', quantity: 1 },
        ],
      }) }
    return email(await send('agreement', { ...(existing ? { existing } : { draft }), recipient, saveOnEmail: true }),
      'agreement-email', existing)
  }

  async function email(res, action, existing) {
    assert.equal(res.status, 200)
    const reader = res.body.getReader()
    const ready = JSON.parse(new TextDecoder().decode((await reader.read()).value).trim())
    const mail = receive()
    assert.equal((await send(action, { id: ready.id, token: ready.token })).status, 204)
    const { token } = await mail
    assert.ok(token === ready.token)
    await reader.cancel()
    return { id: ready.id, token, existing: ready.savedTicket ?? existing }
  }

  async function create(id) {
    const ticket = { id, name: 'Example', email: id + '@example.test', requestType: 'Service request', issue: 'No power' }
    assert.equal((await post(app, '/api/tickets', ticket)).status, 201)
    const saved = await (await fetch(app + '/api/tickets/' + id + '?view=history')).json()
    return { id, version: saved.editVersion, generation: saved.generation }
  }

  const reportUrl = id => app + '/api/tickets/' + id + '/report'
  async function saveReport(id, charges = '1000') {
    const url = reportUrl(id)
    const version = (await fetch(url)).headers.get('X-Record-Version')
    const report = {
      serial: 'SYNTHETIC', date: '2026-04-01', product: 'Sample product', serviceType: 'On-Call Service',
      action: 'First action', recommendation: 'Review', charges, includeGST: true,
      engineer: 'R. Kadhirvelan', otherEngineer: '',
    }
    const saved = await fetch(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Record-Version': version },
      body: JSON.stringify(report),
    })
    assert.equal(saved.status, 204)
  }

  async function sendReport(ticketId, createTicket = true) {
    if (createTicket) await create(ticketId)
    await saveReport(ticketId)
    return email(await send('generate', { ticketId }), 'email')
  }

  try {
    await boot()
    const existing = await create('BOTH')
    const view = await email(await send('agreement', { existing, recipient: 'view@example.test' }), 'agreement-email')
    const report = await sendReport('BOTH', false)
    const cancelReport = await sendReport('CANCEL')
    const staleReport = await sendReport('STALE')
    const expiredReport = await sendReport('PAST')
    const previousReport = await sendReport('PRIOR')
    const disputedReport = await sendReport('DISPUTED')
    const [[stored]] = await admin.query("SELECT HEX(tokenHash) AS hash, deadline FROM report_email_links WHERE ticketId='BOTH'")
    assert.ok(stored.hash.toLowerCase() === report.id)
    const empty = await issue('EMPTY')
    const link = await issue('PENDING')
    const revoked = await issue('REVOKED')
    const expired = await issue('EXPIRED')
    const edited = await issue('EDITED')
    const old = await issue('REPLACED')
    const corrected = await issue('CORRECTED')
    const [[row]] = await admin.query("SELECT HEX(tokenHash) AS hash, deadline FROM ticket_email_links WHERE ticketId='PENDING'")
    assert.ok(row.hash.toLowerCase() === link.id)
    await stop()
    await admin.query("UPDATE report_email_links SET deadline=1 WHERE ticketId='PAST'")
    await admin.query("UPDATE ticket_email_links SET deadline=1 WHERE ticketId='EXPIRED'")
    await admin.query("UPDATE tickets SET issue='Changed' WHERE id='EDITED'")
    await boot()
    assert.equal((await call(expiredReport)).status, 410)
    assert.equal((await call(staleReport)).status, 200)
    await saveReport('STALE', '1200')
    assert.equal((await submit(staleReport)).status, 410)
    assert.equal((await send('revoke', { id: cancelReport.id })).status, 204)
    const freshReport = await email(await send('generate', { ticketId: 'PRIOR' }), 'email')
    assert.equal((await call(disputedReport)).status, 200)
    assert.equal((await call(disputedReport, 'correct', { reason: 'Review charges' })).status, 200)
    const notice = await (await fetch(reportUrl('DISPUTED') + '?view=signing')).json()
    assert.equal(notice.correction, 'Review charges')
    assert.notEqual((await submit(report)).status, 200)
    const approval = await (await call(view)).json()
    assert.equal(approval.summary.ticketId, 'BOTH')
    const review = await call(report)
    assert.equal(review.status, 200)
    const reviewed = await review.json()
    assert.equal(reviewed.snapshot.ticket.id, 'BOTH')
    assert.equal(reviewed.expiresAt, new Date(stored.deadline).toISOString().replace('T', ' ').slice(0, 19))
    assert.equal((await call(expired)).status, 410)
    assert.equal((await call(edited)).status, 410)
    assert.equal((await call(empty)).status, 200)
    assert.equal((await send('revoke', { id: revoked.id })).status, 204)
    const replacement = await issue('REPLACED', old.existing)
    assert.equal((await call(corrected)).status, 200)
    assert.equal((await call(corrected, 'correct', { reason: 'Fix details' })).status, 200)
    assert.notEqual((await submit(link)).status, 200)
    const response = await call(link)
    assert.equal(response.status, 200)
    const { summary, expiresAt } = await response.json()
    assert.equal(summary.ticketId, 'PENDING')
    assert.equal(summary.issue, 'No power')
    assert.equal(summary.products[0].product, 'Laptop')
    assert.equal(summary.products[0].quantity, 2)
    assert.equal(summary.products[1].product, 'Dock')
    assert.equal(summary.promisedAt, '2027-01-12T06:30:00.000Z')
    assert.equal(expiresAt, new Date(row.deadline).toISOString().replace('T', ' ').slice(0, 19))
    assert.equal((await call(link)).status, 200)
    await boot()
    for (const invalid of [cancelReport, staleReport, expiredReport, previousReport, disputedReport]) {
      assert.equal((await call(invalid)).status, 410)
    }
    assert.equal((await call(freshReport)).status, 200)
    assert.equal((await submit(view)).status, 200)
    const signatures = await Promise.all([submit(report, { rating: 4 }), submit(report, { rating: 4 })])
    assert.equal(signatures.filter(r => r.status === 200).length, 1)
    for (const invalid of [revoked, expired, edited, old, corrected]) assert.equal((await call(invalid)).status, 410)
    assert.equal((await call(replacement)).status, 200)
    const attempts = await Promise.all([submit(link), submit(link)])
    assert.equal(attempts.filter(r => r.status === 200).length, 1)
    await boot()
    assert.equal((await call(link)).status, 410)
    assert.equal((await call(view)).status, 410)
    assert.equal((await call(report)).status, 410)
    const both = await (await fetch(app + '/api/tickets/BOTH?view=history')).json()
    assert.equal(both.status, 'New')
    assert.deepEqual(both.originalSummary, approval.summary)
    assert.ok(both.creationSignature)
    const sealed = await (await fetch(reportUrl('BOTH'))).json()
    assert.equal(sealed.rating, 4)
    assert.deepEqual(sealed.signed.snapshot, reviewed.snapshot)
    assert.ok(sealed.signed.strokes.length)
    console.log('PASS independent View Tickets and Service Report approval, feedback, stale report, revoke, expiry, replacement and correction across restarts')
    const ticket = await (await fetch(app + '/api/tickets/PENDING?view=history')).json()
    assert.equal(ticket.status, 'New')
    assert.ok(ticket.creationSignature)
    assert.deepEqual(ticket.originalSummary, summary)
    console.log('PASS New Ticket email across process restarts, expiry, changes, revoke, replacement, correction and single approval')
  } finally {
    await stop()
  }
}
