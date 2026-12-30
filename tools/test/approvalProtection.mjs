import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { approve } from './agreements.mjs'
import { stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

const env = {
  PUBLIC_APP_URL: 'https://sign.example.test',
  AGREEMENT_SMTP_HOST: 'smtp.invalid',
  AGREEMENT_SMTP_USER: 'staff@example.test',
  AGREEMENT_SMTP_PASS: 'fixture',
}
const draft = {
  date: '2026-04-01T10:20:00.000Z', promisedAt: '2026-04-02T10:20:00.000Z',
  requestType: 'Service request', department: 'IT', priority: 'Normal', type: 'Company',
  name: 'Synthetic Company', contact: 'Test Customer', mobile: '9999999999',
  address: 'Test address', email: 'customer@example.test', gst: 'TEST-GST-1',
  issue: 'Screen blank', approximateServiceCharge: '500', advanceAmount: '0',
  products: [{ product: 'Laptop', brand: 'Sample', model: 'A', quantity: 1, problem: 'LCD' }],
}

async function checkDisplay(page, origin, id, state) {
  const label = state === 'stale' ? 'Not approved' : 'Approved'
  await page.goto(origin + '/#tickets')
  const badge = page.locator('.ticket-rows article .row-approval-value')
  for (const view of ['List', 'Grid']) {
    await page.getByRole('button', { name: view + ' view', exact: true }).click()
    assert.equal(await badge.innerText(), label)
  }
  await chooseTicketAction(page, id, 'View Tickets')
  const panel = page.locator('.oc-approval')
  await panel.getByText(state === 'stale' ? /Not approved/ : /Approved ·/).first().waitFor()
  if (state === 'stale') await panel.getByRole('button', { name: 'Send approval email' }).waitFor()
  if (state !== 'creation') {
    const name = state === 'email' ? 'View original signature' : 'View signature'
    await panel.getByRole('button', { name, exact: true }).click()
    await page.getByLabel('Ticket creation signature').locator('polyline').first().waitFor()
    assert.match(await page.locator('.signature-preview').innerText(), /View only/i)
  }
  const download = page.waitForEvent('download', { timeout: 20000 })
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click()
  const data = new Uint8Array(readFileSync(await (await download).path()))
  await checkPdf(data, label, state)
  // Capture the actual preview and print PDFs without sending anything to a printer.
  await page.evaluate(() => {
    window.open = () => ({
      location: {
        replace(url) { window.testPdf = url },
        set href(url) { window.testPdf = url },
      },
      close() {},
    })
  })
  for (const name of ['Preview PDF', 'Print']) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.waitForFunction(() => window.testPdf?.startsWith('blob:'))
    const bytes = await page.evaluate(async () => {
      const response = await fetch(window.testPdf)
      window.testPdf = null
      return Array.from(new Uint8Array(await response.arrayBuffer()))
    })
    await checkPdf(new Uint8Array(bytes), label, state)
  }
  await page.goto('about:blank')
}

async function checkPdf(data, label, state) {
  const loading = getDocument({ data, isEvalSupported: false })
  try {
    const doc = await loading.promise
    const content = await (await doc.getPage(1)).getTextContent()
    const text = content.items.map(item => item.str).join(' ').replace(/\s+/g, ' ')
    assert.ok(text.includes('Customer approval : ' + label), text.slice(-400))
    assert.equal(text.includes('Original ticket acknowledgement'), state === 'creation')
    assert.equal(text.includes('Ticket approved by email'), state === 'email')
    if (state === 'stale') assert.match(text, /7,500\.00/)
  } finally {
    await loading.destroy()
  }
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const outbox = []
  const capture = async (_settings, target, url) => outbox.push({ target, url })
  const transfers = liveTransfers(hostPool, signingConfig(env))
  const app = await serve(origin => host.before(hostPool, {
    signatures: staffRoutes(transfers, { ...env, SIGNING_STAFF_ORIGIN: origin }, capture),
  }))
  const site = await serve(origin => publicSite(transfers, { origin },
    process.env.ITECH_TEST_SIGNING_ROOT), { signing: true })

  async function request(path, body, method = 'POST', version, expected = 200) {
    const origin = path.startsWith('/sign/') ? site.origin : app.origin
    const response = await fetch(origin + path, {
      method,
      headers: {
        origin, 'Content-Type': 'application/json', 'X-Signing-Intent': 'staff',
        'Sec-Fetch-Site': 'same-origin', ...(version && { 'X-Record-Version': version }),
      },
      body: JSON.stringify(body),
    })
    const data = response.status === 204 ? null : await response.json()
    assert.equal(response.status, expected, method + ' ' + path + ' ' + (data?.error ?? ''))
    return data
  }

  const agreement = await approve(app.origin, draft, site.origin)
  const submissionId = crypto.randomUUID()
  const signed = { ...draft, agreement, submissionId }
  const { id, customer } = await request('/api/tickets', signed, 'POST', null, 201)
  assert.deepEqual(await request('/api/tickets', signed), { id })
  // The original proof disappears from the dialog once the stream reports it used.
  assert.deepEqual(await request('/api/tickets', { ...draft, submissionId }), { id })
  await request('/api/tickets', { ...signed, agreement: 'different' }, 'POST', null, 409)
  await request('/api/tickets', { ...signed, issue: 'Changed' }, 'POST', null, 409)
  await request('/api/tickets', { ...signed, submissionId: crypto.randomUUID() }, 'POST', null, 403)
  assert.equal((await admin.query('SELECT COUNT(*) n FROM ticket_signatures'))[0][0].n, 1)
  console.log('PASS signed retry returns original number without consuming another approval')
  const path = '/api/tickets/' + encodeURIComponent(id)
  const history = () => request(path + '?view=history', undefined, 'GET')
  const initial = await history()
  assert.ok(initial.creationSignature?.length && initial.creationSignedAt)
  const original = async () => (await admin.execute(
    'SELECT strokes, signedAt, acknowledgement FROM ticket_signatures WHERE ticketId = ?', [id],
  ))[0][0]
  function checkSnapshot(record) {
    const raw = record.acknowledgement
    const snapshot = typeof raw === 'string' ? JSON.parse(raw) : raw
    assert.equal(snapshot.customer.gst, draft.gst)
    assert.equal(snapshot.summary.ticketId, id)
    assert.equal(snapshot.summary.issue, draft.issue)
    assert.equal(Number(snapshot.summary.approximateServiceCharge), 500)
    assert.equal(snapshot.summary.products[0].quantity, 1)
    assert.ok(snapshot.consent)
  }
  const creation = await original()
  checkSnapshot(creation)
  let edit = { ...draft, customer, id, products: initial.products }
  async function update(changes) {
    edit = { ...edit, ...changes }
    await request(path, edit, 'PUT', (await history()).editVersion)
  }
  async function checkState(state) {
    const detail = await history()
    if (state === 'creation') {
      assert.deepEqual(detail.creationSignature, initial.creationSignature)
      assert.equal(detail.creationSignedAt, initial.creationSignedAt)
    } else {
      assert.ok(!detail.creationSignature && !detail.creationSignedAt)
      assert.deepEqual(detail.originalAcknowledgement?.strokes, initial.creationSignature)
      assert.equal(detail.originalAcknowledgement.signedAt, initial.creationSignedAt)
    }
    assert.equal(Boolean(detail.ticketApproval?.signedAt), state === 'email')
    assert.equal(Boolean(detail.ticketApproval?.pending), state === 'waiting')
    const approved = state === 'creation' || state === 'email'
    const expected = approved ? 'approved' : state === 'waiting' ? 'waiting' : 'not-approved'
    for (const choice of [null, 'Approved', 'Not approved']) {
      const result = await request('/api/tickets/search', {
        term: id, batch: 1, includeApproval: true, ...(choice && { approvals: [choice] }),
      })
      const matches = !choice || (choice === 'Approved') === approved
      assert.equal(result.total, Number(matches))
      assert.deepEqual(result.rows.map(row => row.customerApproval), matches ? [expected] : [])
      assert.doesNotMatch(JSON.stringify(result.rows), /strokes|tokenHash|signature|originalAcknowledgement/i)
    }
    return detail
  }

  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    await request(path, { status: 'Completed', feedback: 'Internal note' }, 'PATCH', initial.editVersion)
    await request(path, { ...edit, issue: 'Rejected edit' }, 'PUT', initial.editVersion, 409)
    await update({ priority: 'High', department: 'Support', approximateServiceCharge: '500.00' })
    assert.equal((await checkState('creation')).status, 'Completed')
    await request(path, { status: 'Pending' }, 'PATCH', (await history()).editVersion)
    assert.equal((await checkState('creation')).status, 'Pending')
    await checkDisplay(page, app.origin, id, 'creation')
    await update({ approximateServiceCharge: '7500' })
    assert.equal(Number((await checkState('stale')).approximateServiceCharge), 7500)
    assert.deepEqual(await original(), creation)
    await checkDisplay(page, app.origin, id, 'stale')
    await update({ approximateServiceCharge: '500' })
    const reverted = await checkState('stale')
    console.log('PASS creation signature, internal edits, revised charge, revert, filters, list, grid and PDF')

    await request('/api/signatures/ticket-approval', { ticketId: id, version: reverted.editVersion },
      'POST', null, 204)
    assert.equal(outbox.length, 1)
    assert.equal(outbox[0].target.agreement.recipient, draft.email)
    const token = new URL(outbox[0].url).hash.slice(1)
    await checkState('waiting')
    const review = await request('/sign/review', { token })
    assert.equal(Number(review.summary.approximateServiceCharge), 500)
    const ink = { name: 'Second Customer', consent: true, strokes: [[[30, 30], [80, 90]]] }
    await request('/sign/sign', { token, ...ink })
    await update({ priority: 'Normal' })
    const approved = await checkState('email')
    assert.deepEqual(approved.ticketApproval.strokes, ink.strokes)
    await checkDisplay(page, app.origin, id, 'email')

    const records = async () => (await admin.execute(
      'SELECT signer, signedAt, strokes, acknowledgement FROM ticket_approvals WHERE ticketId = ? AND signedAt IS NOT NULL', [id],
    ))[0]
    const saved = await records()
    assert.equal(saved.length, 1)
    checkSnapshot(saved[0])
    await update({ gst: 'TEST-GST-2' })
    await checkState('stale')
    await update({ gst: draft.gst })
    const restored = await checkState('stale')
    assert.notEqual(restored.editVersion, approved.editVersion)
    await assert.rejects(transfers.savedTickets.invite(id, approved.editVersion, env.PUBLIC_APP_URL,
      async () => assert.fail('stale staff request sent mail')), { status: 409 })
    assert.deepEqual(await records(), saved)
    console.log('PASS reapproval, original signature preview, GST change and revert with both signatures preserved')

    // Bypass only the one-minute mail throttle, keeping the real invitation and signing logic.
    await transfers.savedTickets.invite(id, restored.editVersion, env.PUBLIC_APP_URL,
      (target, url) => capture(null, target, url))
    const old = new URL(outbox.at(-1).url).hash.slice(1)
    await request('/sign/review', { token: old })
    await update({ products: edit.products.map(line => ({ ...line, quantity: 2 })) })
    await checkState('stale')
    await update({ products: initial.products })
    await checkState('stale')
    await request('/sign/sign', { token: old, ...ink }, 'POST', null, 410)
    assert.deepEqual(await original(), creation)
    assert.deepEqual(await records(), saved)
    console.log('PASS product edit and revert cannot revive an obsolete signing link')
    await update({ name: 'Different customer' })
    const reassigned = await history()
    assert.ok(!reassigned.creationSignature && !reassigned.originalAcknowledgement && !reassigned.ticketApproval)
    assert.deepEqual(await original(), creation)
    assert.deepEqual(await records(), saved)
    console.log('PASS reassignment hides original ink and retains both signed records')
  } finally {
    await browser.close()
  }
})
