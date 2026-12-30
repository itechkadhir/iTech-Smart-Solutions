import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { message } from '../../backend/signing/mail.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { capturePdf, stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

const env = {
  PUBLIC_APP_URL: 'https://sign.example.test',
  AGREEMENT_SMTP_HOST: 'smtp.invalid',
  AGREEMENT_SMTP_USER: 'staff@example.test',
  AGREEMENT_SMTP_PASS: 'fixture',
}
const ink = { name: 'Test Customer', consent: true, strokes: [[[30, 30], [80, 90]]] }
const types = ['Service request', 'Product sales', 'Project', 'Warranty', 'AMC']
const post = (body, origin) => ({
  method: 'POST',
  headers: { origin, 'Content-Type': 'application/json', 'X-Signing-Intent': 'staff', 'Sec-Fetch-Site': 'same-origin' },
  body: JSON.stringify(body),
})

async function pdf(page, status, type) {
  const download = page.waitForEvent('download', { timeout: 20000 })
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click()
  const data = new Uint8Array(readFileSync(await (await download).path()))
  capturePdf('ticket-' + type + '-' + status, data)
  const loading = getDocument({ data, isEvalSupported: false })
  try {
    const doc = await loading.promise
    const content = await (await doc.getPage(1)).getTextContent()
    const text = content.items.map(item => item.str).join(' ').replace(/\s+/g, ' ')
    assert.ok(text.includes('Customer approval : ' + status), text.slice(-400))
  } finally {
    await loading.destroy()
  }
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const outbox = []
  const capture = async (settings, target, url) => outbox.push(message(target, url, settings.SMTP_FROM))
  const transfers = liveTransfers(hostPool, signingConfig(env))
  const app = await serve(origin => host.before(hostPool, {
    signatures: staffRoutes(transfers, { ...env, SIGNING_STAFF_ORIGIN: origin }, capture),
  }))
  // A separate store verifies that the email link does not depend on staff keeping a tab open.
  const site = await serve(origin => publicSite(liveTransfers(hostPool, signingConfig(env)), { origin },
    process.env.ITECH_TEST_SIGNING_ROOT), { signing: true })
  const send = (ticketId, version) => fetch(app.origin + '/api/signatures/ticket-approval',
    post({ ticketId, version }, app.origin))
  const call = (action, token, body = {}) => fetch(site.origin + '/sign/' + action,
    post({ token, ...body }, site.origin))
  const token = () => outbox.at(-1).text.match(/#(approval\.[\w-]{43})/)[1]
  const detail = async id => (await fetch(app.origin + '/api/tickets/' + encodeURIComponent(id) + '?view=history')).json()
  const filtered = async (term, choice) => {
    const response = await fetch(app.origin + '/api/tickets/search', post({
      term, batch: 1, includeApproval: true, approvals: [choice],
    }, app.origin))
    assert.equal(response.status, 200)
    return response.json()
  }
  const approval = async id => {
    const response = await fetch(app.origin + '/api/tickets/search', post({ batch: 1, includeApproval: true }, app.origin))
    const row = (await response.json()).rows.find(row => row.id === id)
    assert.ok(!Object.keys(row).some(key => /strokes|token|hash|signature/i.test(key)))
    return row.customerApproval
  }
  const add = async (id, type, email) => {
    await admin.execute(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
      priority,requestType,product,brand,model,issue,date,status) VALUES (?,?, 'Demo','Demo','9999999999',?,
      'Test address','IT','Normal',?,'Laptop','Dell','3520','Test request',UTC_TIMESTAMP(),'Pending')`,
      [id, id, email, type])
    return (await detail(id)).editVersion
  }
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    page.on('dialog', d => d.accept())
    for (const [i, type] of types.entries()) {
      const id = 'TEST/' + i
      const email = 'demo' + i + '@example.test'
      const version = await add(id, type, email)
      if (i === 0) await page.goto(app.origin + '/#tickets')
      else await page.reload()
      const badge = page.locator('.ticket-rows article').filter({
        has: page.getByLabel('Actions for ticket ' + id, { exact: true }),
      }).locator('.row-approval-value')
      assert.equal(await badge.innerText(), 'Not approved')
      await chooseTicketAction(page, id, 'View Tickets')
      const panel = page.locator('.oc-approval')
      await panel.getByText(/Not approved/).waitFor()
      await pdf(page, 'Not approved', type)
      await panel.getByRole('button', { name: 'Send approval email' }).click()
      await panel.getByText(/Awaiting customer approval/).waitFor()
      const mail = outbox.at(-1)
      assert.equal(mail.to, email)
      assert.ok(mail.subject.includes(id) && mail.html.includes(id))
      assert.equal(mail.html.includes('Minimum service charge'), i === 0)
      assert.ok((await detail(id)).ticketApproval.pending)
      assert.equal(await approval(id), 'waiting')
      const pending = await filtered(id, 'Approved')
      assert.equal(pending.total, 0)
      assert.equal(pending.refreshPending, true)
      assert.equal((await filtered(id, 'Not approved')).rows[0].customerApproval, 'waiting')
      if (i === 1 || i === 2) {
        const refreshed = page.waitForResponse(r => r.url().endsWith('/api/tickets/search'))
        await page.getByLabel('Close history', { exact: true }).click()
        await refreshed
        assert.equal(await badge.innerText(), 'Not approved')
        if (i === 2) {
          await page.getByRole('searchbox', { name: 'Search ticket history' }).fill(id)
          await page.locator('.ticket-register .record-filter').click()
          await page.locator('.ticket-register .filter-popup').getByText('Approved', { exact: true }).click()
          await page.keyboard.press('Escape')
          await page.getByText('No matching tickets', { exact: true }).waitFor()
        }
      }
      const key = token()
      assert.equal((await call('sign', key, ink)).status, 400)
      const customer = await browser.newPage()
      await customer.goto(site.origin + '/sign/#' + key)
      await customer.getByText('Review ticket', { exact: true }).click()
      await customer.getByText(id, { exact: true }).waitFor()
      assert.equal(await customer.locator('.review-terms').getAttribute('href', { timeout: 1500 }).catch(() => null),
        ['?terms=service', null, null, '?terms=warranty', '?terms=amc'][i])
      await customer.getByLabel('Customer full name').fill(ink.name)
      await customer.getByRole('checkbox').check()
      const canvas = customer.locator('canvas')
      await canvas.scrollIntoViewIfNeeded()
      const box = await canvas.boundingBox()
      await customer.mouse.move(box.x + 16, box.y + 16)
      await customer.mouse.down()
      await customer.mouse.move(box.x + 110, box.y + 72, { steps: 10 })
      await customer.mouse.up()
      await customer.getByText('Submit Signature', { exact: true }).click()
      await customer.getByText('Confirm signature', { exact: true }).click()
      await customer.getByText(/ticket approval has been saved/).waitFor()
      await customer.close()
      assert.equal((await call('sign', key, ink)).status, 410)
      assert.equal((await send(id, version)).status, 409)
      const saved = await detail(id)
      assert.equal(saved.status, 'Pending')
      assert.equal(saved.ticketApproval.signer, ink.name)
      assert.ok(saved.ticketApproval.strokes.length)
      assert.equal(await approval(id), 'approved')
      assert.equal((await filtered(id, 'Approved')).rows[0].customerApproval, 'approved')
      assert.equal((await filtered(id, 'Not approved')).total, 0)
      if (i === 1 || i === 2) {
        await badge.filter({ hasText: /^Approved$/ }).waitFor({ timeout: 20000 })
        await chooseTicketAction(page, id, 'View Tickets')
      }
      await pdf(page, 'Approved', type)
      if (!i) {
        await panel.getByText(/Approved ·/).waitFor({ timeout: 20000 })
      }
      await page.reload()
      assert.equal(await badge.innerText(), 'Approved')
      await chooseTicketAction(page, id, 'View Tickets')
      await panel.getByRole('button', { name: 'View signature' }).click()
      await page.locator('.signature-preview polyline').first().waitFor()
      await page.getByLabel('Close history', { exact: true }).click()
      console.log('PASS', type, 'approval email, terms, customer signature, persistence and both PDF states')
    }
    const resendVersion = await add('resend', 'Project', 'resend@example.test')
    assert.equal((await send('resend', resendVersion)).status, 204)
    const first = token()
    assert.equal((await send('resend', resendVersion)).status, 429)
    assert.equal((await call('review', first)).status, 200)
    const replace = callback => transfers.savedTickets.invite('resend', resendVersion, env.PUBLIC_APP_URL, callback)
    await assert.rejects(replace(async () => { throw Error('Simulated email failure') }))
    assert.equal((await call('review', first)).status, 200)
    await replace(async (target, url) => capture({ SMTP_FROM: env.AGREEMENT_SMTP_USER }, target, url))
    assert.equal((await call('review', first)).status, 410)
    assert.equal((await call('review', token())).status, 200)
    console.log('PASS resend throttling, delivery failure rollback and replacement')
    for (const test of ['correct', 'changed', 'expired', 'deleted', 'concurrent']) {
      const version = await add(test, 'Project', test + '@example.test')
      assert.equal((await send(test, 'outdated')).status, 409)
      assert.equal((await send(test, version)).status, 204)
      const key = token()
      assert.equal((await call('review', key)).status, 200)
      if (test === 'correct') {
        assert.equal((await call('correct', key, { reason: 'Please revise' })).status, 200)
        assert.equal((await detail(test)).ticketApproval.correction, 'Please revise')
        assert.equal(await approval(test), 'not-approved')
      } else if (test === 'changed') {
        await admin.execute("UPDATE tickets SET issue='Changed' WHERE id=?", [test])
      } else if (test === 'expired') {
        await admin.execute('UPDATE ticket_approvals SET expiresAt=UTC_TIMESTAMP() WHERE ticketId=?', [test])
      } else if (test === 'deleted') {
        await admin.execute('DELETE FROM tickets WHERE id=?', [test])
      } else {
        const signed = await Promise.all([call('sign', key, ink), call('sign', key, ink)])
        assert.deepEqual(signed.map(r => r.status).sort(), [200, 410])
        assert.equal(await approval(test), 'approved')
        await admin.execute("UPDATE tickets SET issue='Revised after approval' WHERE id=?", [test])
        assert.equal(await approval(test), 'not-approved')
      }
      assert.equal((await call('sign', key, ink)).status, 410)
      assert.equal((await filtered(test, 'Approved')).total, 0)
      assert.equal((await filtered(test, 'Not approved')).total, test === 'deleted' ? 0 : 1)
    }
    console.log('PASS correction, stale review, expired link, deletion and concurrent approval')
  } finally {
    await browser.close()
  }
})
