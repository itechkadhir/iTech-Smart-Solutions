import assert from 'node:assert/strict'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const post = customers => fetch(origin + '/api/customers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Array.isArray(customers) ? { customers } : customers),
  })
  async function imported(customers, count) {
    const res = await post(customers)
    const result = await res.json()
    assert.equal(res.status, 200, result.error)
    assert.deepEqual(result, { imported: count, skipped: customers.length - count })
  }
  async function history(serial) {
    const res = await fetch(origin + '/api/customers/' + serial + '/history')
    assert.equal(res.status, 200)
    return res.json()
  }
  const rows = async () => (await admin.query('SELECT * FROM customers ORDER BY serial'))[0]

  // The original importer used the Company hash even for this Individual.
  const oldId = 'CUST-C6063957675E61A2D618'
  const person = { name: 'Arun', type: 'Individual', mobile: '9000000001' }
  const company = { ...person, type: 'Company' }
  const [saved] = await admin.execute(
    `INSERT INTO customers (customer,name,type,contact,mobile,email,address,whatsapp)
     VALUES (?,?,?,'',?,'','','')`, [oldId, person.name, person.type, person.mobile],
  )
  await admin.execute(
    `INSERT INTO tickets (id,customer,type,name,contact,mobile,email,address,department,
       priority,requestType,product,brand,model,issue,date,historyKey)
     VALUES ('ticket-1',?,?,?,'',?,'','','IT','Normal','Project','','','','Test','2026-12-01',?)`,
    [oldId, person.type, person.name, person.mobile, 'id:' + oldId],
  )
  const original = (await rows())[0]
  const tickets = await history(saved.insertId)
  assert.deepEqual(tickets.map(t => t.reference), ['ticket-1'])
  await imported([person], 0)
  await imported([company, person, company], 1)
  const [prior, other] = await rows()
  assert.deepEqual(prior, original)
  assert.equal(other.type, 'Company')
  assert.notEqual(other.customer, oldId)
  assert.deepEqual(await history(other.serial), [])
  await imported([person, company], 0)
  assert.deepEqual(await history(saved.insertId), tickets)
  console.log('PASS old generated Individual ID retained, Company imported separately and ticket history unchanged')

  const sameContact = { ...person, name: 'Ravi' }
  const profiles = [
    { ...sameContact, type: 'INDIVIDUAL' }, { ...sameContact, type: ' cOmPaNy ' },
    { ...person, mobile: '9000000002' },
    { name: 'Earlier workbook' }, { name: 'Earlier workbook', type: '' },
  ]
  await imported(profiles, 4)
  await imported(profiles, 0)
  await imported([sameContact, { ...sameContact, type: 'Company' }], 0)
  const current = await rows()
  assert.equal(current.find(row => row.name === 'Earlier workbook').type, 'Company')
  assert.deepEqual(current.filter(row => row.name === 'Ravi').map(row => row.type).sort(), ['Company', 'Individual'])
  const explicit = { customer: '00042', name: 'Preserved ID', mobile: '9000000003' }
  const second = { ...explicit, customer: '42' }
  await imported([{ name: explicit.name, mobile: explicit.mobile }, explicit, second, explicit], 2)
  await imported([explicit, second, { name: explicit.name, mobile: explicit.mobile }], 0)
  assert.deepEqual((await rows()).slice(-2).map(row => row.customer), ['00042', '42'])
  console.log('PASS distinct types, names and numbers, default Company, explicit IDs, leading zeros and reimports')

  const before = await rows()
  const newRow = { name: 'Should never be inserted', customer: 'candidate' }
  for (const [conflict, expected] of [
    [{ ...explicit, type: 'Individual' }, 409],
    [{ ...explicit, address: 'Changed address' }, 409],
    [{ ...newRow, mobile: '9999999999' }, 409],
    [{ name: 'Wrong classification', type: 'Other' }, 400],
  ]) {
    const res = await post({ customers: [newRow, conflict], rowNumbers: [7, 19] })
    assert.equal(res.status, expected)
    assert.match((await res.json()).error, /\b19\b/)
    assert.deepEqual(await rows(), before)
  }
  console.log('PASS conflicting existing and in-file IDs and invalid type report the Excel row without partial imports')

  const competing = await Promise.all(['First', 'Second'].map(name =>
    post([{ customer: 'concurrent-id', name }, { name: 'Only with ' + name }]),
  ))
  assert.deepEqual(competing.map(res => res.status).sort(), [200, 409])
  await Promise.all(competing.map(res => res.json()))
  const [winner, sibling] = (await rows()).slice(before.length)
  assert.equal(winner.customer, 'concurrent-id')
  assert.equal(sibling.name, 'Only with ' + winner.name)
  assert.equal((await rows()).length, before.length + 2)
  const same = [{ name: 'Concurrent', type: 'Individual' }]
  const results = await Promise.all([post(same), post(same)])
  assert.ok(results.every(res => res.ok))
  assert.deepEqual((await Promise.all(results.map(res => res.json()))).map(r => r.imported).sort(), [0, 1])
  console.log('PASS concurrent duplicate and conflicting imports commit only one matching batch')

  const shared = { name: 'Concurrent ticket and Excel', type: 'Individual', mobile: '09000000678' }
  const createTicket = data => fetch(origin + '/api/tickets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, requestType: 'Product sales', issue: 'Sample', date: '2026-12-02T10:00:00.000Z' }),
  })
  const [created, uploaded] = await Promise.all([createTicket({ ...shared, id: 'ticket-2' }), post([shared])])
  assert.equal(created.status, 201)
  assert.equal(uploaded.status, 200)
  const matching = (await rows()).filter(row => row.name === shared.name)
  assert.equal(matching.length, 1)
  assert.equal(matching[0].type, 'Individual')
  assert.deepEqual((await history(matching[0].serial)).map(t => t.reference), ['ticket-2'])
  await imported([shared], 0)
  const archived = { ...shared, name: 'Archived profile', customer: '00009' }
  await imported([archived], 1)
  await admin.execute('UPDATE customers SET archivedAt=NOW() WHERE customer=?', [archived.customer])
  const snapshot = await rows()
  await imported([archived, { ...archived, customer: '' }], 0)
  assert.deepEqual(await rows(), snapshot)
  console.log('PASS simultaneous ticket creation and Excel import, exact links and archived profiles')

  const bulk = Array.from({ length: 5000 }, (_, index) => ({
    name: 'Fixture ' + Math.floor(index / 2),
    type: index % 2 ? 'Individual' : 'Company',
    mobile: String(9000010000 + Math.floor(index / 2)),
  }))
  const count = (await rows()).length
  await imported(bulk, bulk.length)
  await imported(bulk, 0)
  const after = await rows()
  assert.equal(after.length, count + bulk.length)
  assert.deepEqual(after.slice(0, before.length), before)
  assert.deepEqual(await history(saved.insertId), tickets)
  console.log('PASS 5,000 mixed customer rows and repeat import with historical customers and links intact')
})
