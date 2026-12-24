// Optional scale check. Exercise the actual route and explain the SQL it sends.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  let statement
  const { origin } = await serve(() => host.before({
    execute(sql, params) {
      statement = [sql, params]
      return hostPool.execute(sql, params)
    },
  }))
  const line = name => ({
    name, productId: 1, price: '100', quantity: 1, sgst: 9, cgst: 9, inclusive: false,
  })
  const insert = 'INSERT INTO quotations (requestId,name,mobile,email,address,products,totalPaise) VALUES ?'
  for (let size = 0; size < 10000;) {
    const batch = Array.from({ length: 250 }, (_, i) => {
      const id = size + i + 1
      const products = [line('Laptop'), line('Router'), line(id === 1 ? 'Scanner' : 'Monitor')]
      return [randomUUID(), 'Fixture ' + id, String(9000000000 + id), '', '', JSON.stringify(products), 35400]
    })
    await admin.query(insert, [batch])
    size += batch.length
    if (size !== 1000 && size !== 10000) continue

    for (const [term, count] of [['lap', 10], ['cann', 1], ['absent', 0]]) {
      const times = []
      for (let n = 0; n < 22; n++) {
        const start = performance.now()
        const response = await fetch(origin + '/api/quotations/search', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ term }),
        })
        assert.equal(response.status, 200)
        const { rows, next } = await response.json()
        if (n) times.push(performance.now() - start)
        assert.equal(rows.length, count)
        assert.equal(Boolean(next), count === 10)
        if (count === 1) assert.equal(rows[0].id, 1)
      }
      const [sql, params] = statement
      const [[plan]] = await admin.execute('EXPLAIN ' + sql, params)
      times.sort((a, b) => a - b)
      console.log('Quotation search', { size, term, type: plan.type, key: plan.key,
        medianMs: Math.round(times[10]), p95Ms: Math.round(times[19]), maxMs: Math.round(times[20]) })
    }
  }
})
