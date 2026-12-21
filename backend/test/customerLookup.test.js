import assert from 'node:assert/strict'
import test from 'node:test'
import mysql from 'mysql2/promise'
import { existingCustomerIds, insertCustomers, lookupQueries } from '../customerLookup.js'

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

test('later lookups preserve both original and regenerated customer IDs', async () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    customer: 'row-' + i,
    name: 'x'.repeat(200),
  }))
  const legacy = { customer: 'CUST-12345678901234567890' }
  const connection = {
    escape: mysql.escape,
    format: mysql.format,
    async query(sql) {
      return sql.includes("'row-2999'") ? [[legacy]] : [[rows[2]]]
    },
  }
  const ids = await existingCustomerIds(connection, rows, () => rows[0].customer)
  assert.deepEqual(ids, new Set([rows[2].customer, legacy.customer, rows[0].customer]))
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
