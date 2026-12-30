// Only loaded in the disposable perf server. Keep request attribution even
// when a pooled connection is handed off by a different request.
import { subscribe } from 'node:diagnostics_channel'
import { AsyncLocalStorage } from 'node:async_hooks'
import assert from 'node:assert/strict'

const focused = new Set(['dashboard', 'quotations', 'ticketNumber', 'customerTickets'])
const round = value => Math.round(value * 100) / 100

function statement(sql) {
  if (/FROM information_schema.TABLES/i.test(sql)) return 'metadata'
  if (/FROM quotation_records/i.test(sql)) return 'quotationPage'
  if (/MIN\(date\) AS date/i.test(sql)) return 'summary'
  if (/ORDER BY createdAt DESC, id DESC LIMIT 4/i.test(sql)) return 'recent'
  if (/AS job.*AS matches/is.test(sql)) return 'matches'
  return 'other'
}

export function profileReads(pool) {
  const context = new AsyncLocalStorage()
  subscribe('itech.shared-read', () => {
    const trace = context.getStore()
    if (trace) trace.shared = true
  })
  const examples = new Map()
  const core = pool.pool
  const acquire = core.getConnection.bind(core)
  // Both automatic pool queries and explicit transactions enter here. Record
  // the wait on the original request, not the request releasing the connection.
  core.getConnection = callback => {
    const trace = context.getStore()
    if (!trace) return acquire(callback)
    const start = performance.now()
    return acquire((err, db) => {
      trace.wait += performance.now() - start
      trace.checkouts++
      context.run(trace, callback, err, db)
    })
  }

  function measure(db, methods) {
    for (const method of methods) {
      const call = db[method].bind(db)
      db[method] = async (...args) => {
        const trace = context.getStore()
        if (!trace) return call(...args)
        const label = typeof args[0] === 'string' ? statement(args[0]) : method
        const key = trace.route + '.' + label
        if (!examples.has(key) && ['matches', 'summary', 'recent', 'quotationPage'].includes(label)) {
          assert.match(args[0], /^\s*SELECT\b/i)
          examples.set(key, args)
        }
        // The four measured paths issue serial statements within a request.
        assert.ok(!trace.running, 'Concurrent SQL requires per-operation attribution')
        trace.running = true
        const prior = trace.wait
        const start = performance.now()
        try {
          return await call(...args)
        } finally {
          const elapsed = performance.now() - start - (trace.wait - prior)
          trace.statements[label] = (trace.statements[label] ?? 0) + elapsed
          trace.running = false
        }
      }
    }
  }
  measure(pool, ['query', 'execute'])
  const checkout = pool.getConnection.bind(pool)
  pool.getConnection = async () => {
    const db = await checkout()
    // mysql2 returns a fresh promise wrapper for each checkout.
    if (context.getStore()) measure(db, ['beginTransaction', 'query', 'execute', 'commit', 'rollback'])
    return db
  }

  return {
    middleware(req, res, next) {
      const route = req.get('X-Fixture-Route')
      if (!focused.has(route)) return next()
      const trace = { route, wait: 0, checkouts: 0, statements: {} }
      const json = res.json.bind(res)
      res.json = body => {
        const statements = Object.fromEntries(
          Object.entries(trace.statements).map(([label, ms]) => [label, round(ms)]),
        )
        res.set('X-Fixture-Profile', JSON.stringify({
          wait: round(trace.wait), checkouts: trace.checkouts, statements, shared: trace.shared,
        }))
        return json(body)
      }
      context.run(trace, next)
    },
    async plans(admin) {
      const result = {}
      for (const [key, [sql, params]] of examples) {
        const [rows] = await admin.query('EXPLAIN ' + sql, params)
        result[key] = rows.map(({ table, type, key, rows, Extra }) => ({ table, type, key, rows, Extra }))
      }
      return result
    },
  }
}
