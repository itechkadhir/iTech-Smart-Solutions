import assert from 'node:assert/strict'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  const signatures = (req, res, next) => next()
  const strokes = [[[1, 2], [3, 4]]]
  signatures.reserveAgreement = () => ({
    strokes, signedAt: '2026-12-23 10:00:00', consentVersion: '1',
    summaryHash: Buffer.alloc(32), finish: outcome => assert.equal(outcome, 'committed'),
  })
  const app = host.before(hostPool, { signatures })
  const { origin } = await serve(() => app)
  const profile = {
    name: 'Sample', type: 'Company', contact: 'Test', mobile: '9876543210',
    email: 'test@example.test', address: 'Test road', gst: 'TEST123',
  }
  async function post(path, data, status = 201) {
    const res = await fetch(origin + '/api/' + path, {
      method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' },
    })
    const result = await res.json()
    assert.equal(res.status, status, JSON.stringify(result))
    return result
  }
  const ticket = (id, data = profile, status) => post('tickets', { ...data, id }, status)
  const search = (filters, status = 200) => post('tickets/search', { paged: true, ...filters }, status)
  await ticket('SIGNED', { ...profile, agreement: 'A'.repeat(43), priority: 'High' })
  await ticket('REASSIGNED', { ...profile, agreement: 'B'.repeat(43) })
  await admin.execute("UPDATE tickets SET name='Other' WHERE id='REASSIGNED'")
  for (let i = 0; i < 12; i++) await ticket('OPEN-' + i, { ...profile, priority: 'High' })
  for (const type of ['Project', 'AMC', 'Product sales', 'Warranty']) {
    await ticket('TYPE-' + type.replace(' ', '-'), {
      ...profile, requestType: type,
      products: type === 'Warranty' ? [{product: 'Laptop', quantity: 1, serials: ['Example']}] : [],
    })
    assert.equal((await search({requestTypes: [type]})).total, 1)
  }
  assert.equal((await search({})).total, 18)
  assert.equal((await search({requestTypes: ['Project', 'AMC']})).total, 2)
  const approved = await search({approvals: ['Approved']})
  assert.deepEqual(approved.rows.map(t => t.id), ['SIGNED'])
  const pending = { approvals: ['Not approved'], requestTypes: ['Service request'], priorities: ['High'], term: 'sample' }
  const first = await search(pending)
  assert.equal(first.total, 12)
  assert.equal(first.rows.length, 10)
  assert.ok(first.next)
  const second = await search({ ...pending, before: first.next })
  assert.equal(second.rows.length, 2)
  assert.equal(new Set([...first.rows, ...second.rows].map(t => t.id)).size, 12)
  assert.equal((await search({ approvals: ['Not approved'], priorities: ['Normal'] })).rows[0].id, 'REASSIGNED')
  assert.equal((await search({ approvals: ['Not approved', 'Approved'] })).total, 14)
  assert.equal((await search({ approvals: ['Not approved'], requestTypes: ['AMC'] })).total, 0)
  await search({ approvals: ['Other'] }, 400)
  await search({ requestTypes: 'AMC' }, 400)
  console.log('PASS all five request types, priority, approval, changed customer, combinations, paging, invalid input')
})
