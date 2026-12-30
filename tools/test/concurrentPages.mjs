import assert from 'node:assert/strict'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  async function read(path, body) {
    const response = await fetch(origin + '/api/' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  await admin.query(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
      priority,requestType,product,brand,model,issue,date,createdAt,archivedAt)
    SELECT CONCAT('T',seq),'C','Customer','','','','','IT','Normal','Product sales','','','','Issue',
      IF(seq=1,'2026-06-01 04:00:00','2026-06-01 21:00:00'),'2026-01-01',IF(seq=7,NOW(),NULL)
      FROM seq_1_to_7`)
  const dashboard = zone => read('tickets?view=dashboard&recent=4&zone=' + encodeURIComponent(zone))
  const [local, utc] = await Promise.all([dashboard('Asia/Kolkata'), dashboard('UTC')])
  assert.equal(local.summary.length, 2)
  assert.equal(utc.summary.length, 1)
  assert.equal(Number(utc.summary[0].weight), 6)
  assert.deepEqual(local.recent.map(t => t.id), ['T6','T5','T4','T3'])
  await admin.query("UPDATE tickets SET status='Completed' WHERE id='T6'")
  assert.equal((await dashboard('UTC')).recent[0].status, 'Completed')

  await admin.query(`INSERT INTO quotation_records (id,quoteNumber,details,searchText,revision,updatedAt)
    SELECT LPAD(seq,4,'0'), CONCAT('Q',seq),JSON_OBJECT('number',CONCAT('Q',seq),'valid','2035-01-01'),
      'all records',IF(seq=13,0,1),'2026-01-01' FROM seq_1_to_24`)
  await admin.query("INSERT INTO ticket_identities (ticketId) VALUES ('T6')")
  await admin.query(`INSERT INTO quotation_ticket_links(quoteId,ticketKey,customer,ticketDate)
    SELECT '0024',ticketKey,'C','2026-01-01' FROM ticket_identities WHERE ticketId='T6'`)
  const history = body => read('quotations/history', body)
  const requests = Array.from({ length: 100 }, (_, i) => ({
    page: 1 + (i % 4), oldest: Math.floor(i / 4) % 2 === 0, includeCounts: i % 3 === 0,
  }))
  const pages = await Promise.all(requests.map(history))
  const reference = await Promise.all(requests.map(options => history({ ...options, term: 'all records' })))
  assert.deepEqual(pages, reference)
  assert.equal(pages[0].total, 23)
  assert.equal(pages[2].rows.length, 3)
  assert.equal(pages[3].total, 0)
  assert.equal(pages[4].rows[0].link.id, 'T6')
  await admin.query("UPDATE tickets SET id='T-new' WHERE id='T6'")
  assert.equal((await history({})).rows[0].link.id, 'T-new')
  await admin.query("UPDATE tickets SET customer='other' WHERE id='T-new'")
  assert.equal((await history({})).rows[0].link, null)
  await admin.query("UPDATE quotation_records SET revision=0 WHERE id='0024'")
  assert.equal((await history({})).total, 22)
  console.log('PASS dashboard zones, archive, ties, refresh and 100 concurrent quotation pages with links and counts')
}, { connectionLimit: 5 })
