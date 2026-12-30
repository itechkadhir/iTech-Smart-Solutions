import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { searchTickets, ticketHistory } from '../../backend/search.js'
import { addTicketApprovals } from '../../backend/signing/ticketApproval.js'
import { reviewOf } from '../../backend/signing/approvalReview.js'
import { ticketBatchSize } from '../../shared/recordOptions.mjs'

const ticket = n => 'iTSS2026-2027/' + String(n).padStart(5, '0') + 'SA'
const identity = row => row

async function seed(db) {
  assert.equal((await db.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await db.query(`INSERT INTO customers (customer, name, type, contact, mobile, whatsapp, email, address, gst)
    SELECT CONCAT('CUS',seq), CONCAT('Customer ',seq), 'Individual', 'Test', CONCAT('91000',LPAD(seq,5,'0')),
      '', CONCAT(seq,'@example.invalid'), 'Example Road', CONCAT('GST',seq) FROM seq_1_to_10000`)
  await db.query(`INSERT INTO tickets (id, customer, name, contact, mobile, email, address, department,
      priority, requestType, product, brand, model, issue, date, createdAt)
    SELECT CONCAT('iTSS2026-2027/', LPAD(s.seq,5,'0'), 'SA'), c.customer, c.name, c.contact, c.mobile,
      c.email, c.address, 'IT', IF(s.seq%5=0,'High','Normal'), 'Product sales', '', '', '', 'Test request',
      '2026-01-01' + INTERVAL (s.seq*11%365) DAY, '2026-01-01' + INTERVAL s.seq SECOND
    FROM seq_1_to_50000 s JOIN customers c ON c.customer=CONCAT('CUS',1+(s.seq-1)%10000)`)
  const [rows] = await db.query('SELECT * FROM tickets ORDER BY id LIMIT 1000')
  await db.query('INSERT INTO ticket_approvals (ticketId, reviewHash, signedAt, expiresAt) VALUES ?', [
    rows.map(row => [row.id, reviewOf(row, []).hash, '2026-01-01', '2026-01-01']),
  ])
  await db.query('ANALYZE TABLE tickets, customers, ticket_approvals')
}

async function measure(db, label, options, expected) {
  const times = []
  let calls
  const query = { term: '', batch: 1, includeApproval: true, ...options }
  const measured = {
    query(...args) { calls++; return db.query(...args) },
    execute(...args) { calls++; return db.execute(...args) },
  }
  for (let run = 0; run < 4; run++) {
    calls = 0
    const start = performance.now()
    const page = query.key
      ? await ticketHistory(measured, query.key, query)
      : await searchTickets(measured, query, identity)
    if (!query.key && !query.approval) await addTicketApprovals(measured, page.rows)
    if (run) times.push(performance.now() - start)
    assert.equal(page.total, expected, label)
    assert.ok(page.rows.length && page.rows.length <= ticketBatchSize)
    if (query.approval) {
      assert.ok(page.rows.every(r => r.customerApproval === (query.approval === 'Approved' ? 'approved' : 'not-approved')))
      assert.ok(calls < 20, 'Approval checks should be batched for 1,000 signed tickets')
    }
  }
  console.log('PASS', label, expected, 'matches', calls, 'queries, median ms', times.sort((a, b) => a - b)[1].toFixed(1))
}

await stage(async ({ admin: db }) => {
  await seed(db)
  for (const args of [
    ['First page', {}, 50000], ['Deep page', { batch: 500 }, 50000],
    ['Ticket number', { term: ticket(24521).toLowerCase() }, 1],
    ['Customer name', { term: 'customer 9012' }, 5], ['GST', { term: 'gst1009' }, 5],
    ['Approved', { approval: 'Approved' }, 1000], ['Not approved', { approval: 'Not approved' }, 49000],
    ['Customer and approval', { approval: 'Approved', term: 'customer 1' }, 112],
    ['Customer history', { key: 'id:CUS9045' }, 5],
    ['Selected ticket', { key: 'id:CUS9045', selectedId: ticket(19045) }, 5],
  ]) await measure(db, ...args)

  const search = params => searchTickets(db, { batch: 1, includeApproval: true, ...params }, identity)
  // The old binary comparison distinguishes customer keys by case and trailing spaces.
  await db.query("UPDATE customers SET hiddenFromHistory=1, gst='GST_%Test' WHERE customer='CUS1'")
  await db.query("UPDATE tickets SET customer='cus1' WHERE id=?", [ticket(10001)])
  await db.query("UPDATE tickets SET customer='CUS1 ' WHERE id=?", [ticket(20001)])
  const gst = await search({ term: 'gst_%test' })
  assert.deepEqual(gst.rows.map(r => r.id).sort(), [1, 30001, 40001].map(ticket))
  assert.equal((await search({ term: 'gst_%test', name: 'unrelated' })).total, 0)
  assert.equal((await search({ term: 'gst_%test', mobile: '9100000001' })).total, 3)

  // Exercise both sides of a candidate batch boundary and a superseding invitation.
  await db.query('UPDATE tickets SET approvalRevision=1 WHERE id=?', [ticket(256)])
  await db.query('UPDATE tickets SET archivedAt=NOW() WHERE id=?', [ticket(257)])
  for (const n of [258, 259]) {
    const [[row]] = await db.query('SELECT * FROM tickets WHERE id=?', [ticket(n)])
    await db.query(`INSERT INTO ticket_approvals (ticketId, tokenHash, reviewHash, expiresAt)
      VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL ? DAY)`, [
      row.id, Buffer.alloc(32, n - 250), reviewOf(row, []).hash, n === 258 ? 1 : -1,
    ])
  }
  const approved = await search({ approval: 'Approved', sort: 'oldest', batch: 17 })
  assert.equal(approved.total, 996)
  assert.equal(approved.rows.length, 36)
  assert.equal(approved.refreshPending, true)
  const negative = await search({ approval: 'Not approved', sort: 'oldest' })
  assert.equal(negative.total, 49003)
  assert.deepEqual(negative.rows.slice(0, 3).map(row => [row.id, row.customerApproval]), [
    [ticket(256), 'not-approved'], [ticket(258), 'waiting'], [ticket(259), 'not-approved'],
  ])
  const last = await search({ approval: 'Not approved', batch: 817 })
  assert.equal(last.total, 49003)
  assert.equal(last.rows.length, 43)
  assert.equal((await search({ batch: 835 })).total, 0)
  assert.equal((await search({ approval: 'Approved', term: 'no-such-ticket' })).total, 0)
  console.log('PASS exact customer links, advanced filters, stale and superseded approvals, archived rows and final pages')
})
