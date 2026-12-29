import assert from 'node:assert/strict'
import test from 'node:test'
import mysql from 'mysql2/promise'
import { insertCustomers, lookupQueries, planCustomerImport } from '../customerLookup.js'

test('small lookups keep one query and respect the inclusive byte boundary', () => {
  const rows = [
    { customer: "A'B", name: 'One' },
    { customer: 'C?', name: 'தமிழ்' },
  ]
  const [sql] = [...lookupQueries(mysql, rows)]
  const bytes = Buffer.byteLength(sql)
  assert.ok(sql.includes(mysql.escape(rows[0].customer)))
  assert.ok(sql.includes(mysql.escape(rows[1].name)))
  assert.deepEqual([...lookupQueries(mysql, rows, bytes)], [sql])
  assert.equal([...lookupQueries(mysql, rows, bytes - 1)].length, 2)
  assert.throws(() => [...lookupQueries(mysql, rows, 10)], RangeError)
})

test('5,000 names with escaped text and Unicode stay within the SQL budget', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    customer: 'id-' + i,
    name: "ம🟩'\\".repeat(45),
  }))
  const statements = [...lookupQueries(mysql, rows)]
  assert.ok(statements.length > 1)
  for (const sql of statements) assert.ok(Buffer.byteLength(sql) <= 512 * 1024)
  const ids = statements.flatMap((sql) => sql.match(/id-\d+/g))
  assert.deepEqual(
    ids,
    rows.map((row) => row.customer),
  )
})

test('all batches are checked before deciding which saved profiles and IDs to skip', async () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    customer: '', name: 'x'.repeat(200) + i, type: 'Individual',
  }))
  const legacy = { ...rows[0], customer: 'CUST-12345678901234567890' }
  rows[2].customer = '00042'
  rows.push(legacy)
  let calls = 0
  const connection = {
    escape: mysql.escape,
    format: mysql.format,
    async query(sql) {
      calls++
      return sql.includes(legacy.customer) ? [[legacy]] : [[rows[2]]]
    },
  }
  const pending = await planCustomerImport(connection, rows, undefined, assert.ok)
  assert.ok(calls > 1)
  assert.equal(pending.length, rows.length - 3)
  assert.ok(!pending.some(row => row.name === legacy.name || row.customer === '00042'))
})

test('a later explicit ID wins over an ID-less match without changing the order of other records', async () => {
  const example = { name: 'Sample', type: 'Individual', mobile: '00099' }
  const rows = [example, { ...example, name: 'Other' }, { ...example, customer: '00042' }, example]
  const empty = { escape: mysql.escape, format: mysql.format, query: async () => [[]] }
  const pending = await planCustomerImport(empty, rows, undefined, assert.ok)
  assert.deepEqual(pending.map(row => row.name), ['Other', 'Sample'])
  assert.equal(pending[1].customer, '00042')
  assert.ok(!example.customer)
})

test('the original Company ID stays stable, and matching Individuals get a separate ID', async () => {
  const profile = { name: 'Arun', type: 'Company', contact: '', mobile: '9000000001',
    email: '', address: '', whatsapp: '', gst: '' }
  const rows = [profile, { ...profile, type: 'Individual' }]
  const empty = { escape: mysql.escape, format: mysql.format, query: async () => [[]] }
  const [company, individual] = await planCustomerImport(empty, rows, undefined, assert.ok)
  assert.equal(company.customer, 'CUST-C6063957675E61A2D618')
  assert.notEqual(individual.customer, company.customer)
})

test('batched writes fit the byte limit and preserve order across input duplicates', async () => {
  const inserted = []
  const connection = {
    format: mysql.format,
    async query(sql, values) {
      assert.ok(Buffer.byteLength(mysql.format(sql, values)) <= 512 * 1024)
      const [batch] = values
      inserted.push(...batch.map(([id]) => id))
      return [{ affectedRows: batch.length, warningStatus: 0 }]
    },
  }
  const rows = Array.from({ length: 90 }, (_, index) => ({
    customer: 'C' + index,
    name: 'Example',
    address: "அ'".repeat(5900),
  }))
  const seen = new Set(['C0'])
  const count = await insertCustomers(connection, [...rows, ...rows], seen)
  assert.equal(count, 89)
  assert.deepEqual(
    inserted,
    rows.slice(1).map((row) => row.customer),
  )
})
