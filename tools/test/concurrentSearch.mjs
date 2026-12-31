import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { ticketSearchBatch } from '../../backend/search.js'
import { stats } from './performanceRequests.mjs'

const ticket = n => 'iTSS2026-2027/' + String(n).padStart(6, '0') + 'SA'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await admin.query(`INSERT INTO customers (customer,name,contact,mobile,whatsapp,email,address,gst)
    SELECT CONCAT('C',seq), CONCAT('Customer ',seq),'Test',CONCAT('91000',LPAD(seq,5,'0')),
      '',CONCAT(seq,'@example.invalid'),'Sample address',CONCAT('GST',seq) FROM seq_1_to_50000`)
  await admin.query(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
      priority,requestType,product,brand,model,issue,date,createdAt)
    SELECT CONCAT('iTSS2026-2027/',LPAD(seq,6,'0'),'SA'),c.customer,c.name,c.contact,c.mobile,c.email,
      c.address,'IT',IF(seq%5=0,'High','Normal'),'Product sales','','','','Sample request',
      '2026-01-01' + INTERVAL (seq*11%365) DAY, '2026-01-01' + INTERVAL seq SECOND
    FROM seq_1_to_100000 JOIN customers c ON c.customer=CONCAT('C',1+(seq-1)%50000)`)
  await admin.query('ANALYZE TABLE tickets, customers')
  const { origin } = await serve(() => host.before(hostPool, {}))
  async function read(term, options = {}) {
    const start = performance.now()
    const result = await fetch(origin + '/api/tickets/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ term, batch: 1, includeApproval: true, ...options }),
      signal: AbortSignal.timeout(60000),
    })
    assert.equal(result.status, 200)
    const page = await result.json()
    return { page, ms: Math.round(performance.now() - start) }
  }
  await read(ticket(12345))
  const rows = await Promise.all(Array.from({ length: 100 }, async (_, i) => {
    const n = 41000 + i
    const result = await read(i % 2 ? ticket(n) : 'Customer ' + n)
    const ids = i % 2 ? [ticket(n)] : [ticket(n), ticket(n + 50000)]
    assert.equal(result.page.total, ids.length)
    assert.deepEqual(result.page.rows.map(row => row.id).sort(), ids)
    assert.ok(result.page.rows.every(row => row.customerApproval === 'not-approved'))
    return result
  }))
  console.log('100 distinct concurrent searches', stats(rows))
  // Exact ticket terms must still find other tickets via a linked address.
  await admin.execute("UPDATE customers SET address=?, hiddenFromHistory=1 WHERE customer='C42000'", [ticket(43000)])
  await admin.query("UPDATE tickets SET customer='c42000' WHERE id='iTSS2026-2027/092000SA'")
  const cases = [
    [ticket(43000)], ['customer 41042', { sort: 'oldest' }], ['gst41033'],
    ['customer 41042', { priorities: ['High'] }], ['no-match'], ['customer 41042', { batch: 2 }],
    ['9100041042'], ['gst_41033'], ['café'], ['customer 41042', { approvals: ['Approved'] }],
  ]
  const expected = []
  for (const args of cases) expected.push((await read(...args)).page)
  assert.deepEqual(expected[0].rows.map(row => row.id).sort(), [ticket(42000), ticket(43000)])
  const pages = await Promise.all(cases.map(async args => (await read(...args)).page))
  assert.deepEqual(pages, expected)
  // Force a shared scan without relying on the HTTP arrival window. Compare
  // the exact keys with standalone results, including overlapping searches
  // and a ticket whose linked customer key differs only in case.
  const terms = ['customer 4104', 'customer 41042', 'customer 41049', ticket(43000).toLowerCase(),
    'gst41042', 'gst41049', 'gst_41033', 'no-match']
  const direct = []
  for (const term of terms) direct.push((await read(term)).page.rows.map(row => row.id).sort())
  const batch = ticketSearchBatch(hostPool, async (search, db, keys) => keys?.ids.slice().sort())
  const options = term => ({ term, batch: 1, includeApproval: true })
  const [, ...grouped] = await Promise.all(['first', ...terms].map(term => batch(options(term))))
  assert.deepEqual(grouped, direct)
  // Two tickets each for customer 4104 and customers 41040 through 41049.
  assert.equal(grouped[0].length, 22)
  assert.deepEqual(grouped[3], [ticket(42000), ticket(43000)])
  assert.deepEqual(grouped[6], [])
  console.log('PASS shared prefixes, overlapping terms, exact linked keys and empty matches')
  const broad = await Promise.all(['customer 4', 'gst41033', 'customer 41042'].map(term => read(term)))
  assert.ok(broad[0].page.total > 256)
  assert.deepEqual(broad[1].page, expected[2])
  assert.equal(broad[2].page.total, 2)
  console.log('PASS full ticket number, hidden customer, narrow and broad terms, filters, approvals and paging')
}, { connectionLimit: 5 })
