import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { reportLinks } from '../../backend/signing/reportLinks.js'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { reportState } from '../../backend/reportSignatures.js'
import { check } from '../../backend/signing/validation.js'
import { liveTransfers } from '../../backend/signing/store.js'
import { serviceReportVersion } from '../../frontend/src/serviceReportTerms.js'

await stage(async ({ admin, hostPool }) => {
  const id = 'DEMO-48'
  const origin = 'https://sign.example.invalid'
  await admin.execute(
    `INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status)
     VALUES (?,?,'Demo','Customer','9000000000','test@example.invalid','Test','Test','Normal','Service request','Printer','Demo','X','Test issue',NOW(),'Pending')`,
    [id, id])
  const report = {
    date: '2026-12-30', serial: 'TEST', product: 'Printer', serviceType: 'On-Call Service',
    action: 'Test', recommendation: 'Review', charges: '100', includeGST: false,
    engineer: 'R. Kadhirvelan', otherEngineer: '', serviceReportVersion,
  }
  await admin.execute('INSERT INTO service_reports (ticketId,details) VALUES (?,?)', [id, JSON.stringify(report)])
  const state = () => reportState(hostPool, id, check)
  const original = await state()
  const snapshot = snapshotOf({ ...original.ticket, details: report }).snapshot
  const links = reportLinks(hostPool)
  const send = async (reject = false) => {
    let token
    const status = await links.invite(id, original.state.version, JSON.parse(JSON.stringify(snapshot)), origin, async (target, url) => {
      if (reject) throw Error('Simulated mail failure')
      token = new URL(url).hash.slice(1)
      assert.match(token, /^report\.[\w-]{43}$/)
      assert.ok(target.persistent)
    })
    assert.equal(status.status, 'Email Sent')
    assert.ok(!JSON.stringify(status).includes(token))
    return { token, status }
  }
  const config = { preview: true, hours: 48, agreementOrigin: () => origin }
  // A fresh API instance for each operation must not depend on a staff window or stream.
  const customer = (token, action = 'review', input) =>
    liveTransfers(hostPool, config).customer(action, token, input, true)
  const input = { name: 'Sample', remarks: 'Test', rating: 4, strokes: [[[0, 0], [75, 80]]] }
  const first = await send()
  await assert.rejects(liveTransfers(hostPool, config).customer('review', first.token), { status: 410 })
  await assert.rejects(customer(first.token, 'sign', input), /Review the report first/)
  await assert.rejects(send(true), /Simulated mail failure/)
  await customer(first.token)
  assert.equal((await links.status(id)).status, 'Viewed')
  await links.revoke(id, first.status.requestId)
  await assert.rejects(customer(first.token), { status: 410 })
  const second = await send()
  const third = await send()
  await assert.rejects(customer(second.token), { status: 410 })
  await assert.rejects(links.revoke(id, second.status.requestId), { status: 410 })
  await admin.execute('UPDATE report_email_links SET deadline=? WHERE ticketId=?', [Date.now() - 1, id])
  await assert.rejects(customer(third.token), { status: 410 })
  assert.equal((await links.status(id)).status, 'Expired')
  const fourth = await send()
  await customer(fourth.token)
  await customer(fourth.token, 'correct', { reason: 'Fix product' })
  assert.deepEqual(await links.status(id), { status: 'Correction Requested', reason: 'Fix product' })
  await assert.rejects(customer(fourth.token, 'sign', input), { status: 410 })
  const fifth = await send()
  await customer(fifth.token)
  await admin.execute("UPDATE tickets SET email='new@example.invalid' WHERE id=?", [id])
  await assert.rejects(customer(fifth.token, 'sign', input), { status: 410 })
  await admin.execute("UPDATE tickets SET email='test@example.invalid' WHERE id=?", [id])
  const last = await send()
  await customer(last.token)
  const results = await Promise.allSettled([1, 2, 3].map(() => customer(last.token, 'sign', input)))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal((await links.status(id)).status, 'Signed')
  assert.equal((await state()).state.report.rating, 4)
  assert.deepEqual((await state()).state.signatures.customer.strokes, input.strokes)
  console.log('PASS restart, failed resend, revoke, expiry, corrections, stale customer, concurrent single-use signing and rating')
})
