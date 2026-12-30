import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { installTicketSubmissions } from '../../backend/ticketSubmissionMigration.js'

await stage(async ({ admin, host, hostPool, serve }) => {
  const { origin } = await serve(() => host.before(hostPool, {}))
  const create = async body => {
    const response = await fetch(origin + '/api/tickets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const counts = async () => {
    const [[row]] = await admin.query(`SELECT
      (SELECT COUNT(*) FROM ticket_submissions) submissions,
      (SELECT COUNT(*) FROM tickets) tickets,
      (SELECT COUNT(*) FROM ticket_identities) identities,
      (SELECT COUNT(*) FROM customers) customers,
      (SELECT SUM(lastNumber) FROM ticket_sequences) sequenceNumber`)
    return [row.submissions, row.tickets, row.identities, row.customers, Number(row.sequenceNumber)]
  }

  await admin.query("INSERT INTO customers(customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Demo','','','','','')")
  // A selected customer skips the directory lock, so the database must serialize these requests.
  const draft = { customer: 'C1', name: 'Demo', requestType: 'Project', issue: 'Same site',
    date: '2026-04-22T09:00:00.000Z', id: '', submissionId: crypto.randomUUID() }
  for (const submissionId of [null, '', 123, [], {}, 'not-a-uuid']) {
    assert.equal((await create({ ...draft, submissionId })).status, 400)
  }
  assert.deepEqual(await counts(), [0, 0, 0, 1, 0])
  const replies = await Promise.all(Array.from({ length: 8 }, () => create(draft)))
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 200, 200, 200, 200, 200, 200, 201])
  const id = replies.find(r => r.status === 201).data.id
  assert.ok(id && replies.every(result => result.data.id === id))
  assert.deepEqual(await counts(), [1, 1, 1, 1, 1])
  await installTicketSubmissions(admin, 'synthetic', 'test_host')
  const reordered = Object.fromEntries(Object.entries(draft).reverse())
  assert.deepEqual(await create(reordered), { status: 200, data: { id } })
  assert.equal((await create({ ...draft, issue: 'Different job' })).status, 409)
  assert.deepEqual(await counts(), [1, 1, 1, 1, 1])
  console.log('PASS eight simultaneous submissions created one ticket and used one sequence number')

  const fresh = { ...draft, submissionId: crypto.randomUUID() }
  const another = await create(fresh)
  assert.equal(another.status, 201)
  assert.notEqual(another.data.id, id)
  assert.deepEqual(await counts(), [2, 2, 2, 1, 2])
  await admin.execute("UPDATE tickets SET id='RENAMED' WHERE id=?", [id])
  assert.deepEqual(await create(draft), { status: 200, data: { id: 'RENAMED' } })
  await admin.execute("UPDATE tickets SET archivedAt=NOW() WHERE id='RENAMED'")
  assert.equal((await create(draft)).status, 409)
  await admin.execute("DELETE FROM tickets WHERE id='RENAMED'")
  assert.equal((await create(draft)).status, 409)
  assert.deepEqual(await counts(), [2, 1, 1, 1, 2])
  console.log('PASS identical new draft is allowed, old retries follow renames and cannot revive deleted or archived tickets')
})
