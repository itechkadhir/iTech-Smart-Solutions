import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as wait } from 'node:timers/promises'

const requests = new AsyncLocalStorage()
const unavailable = () => Object.assign(new Error('Request budget reached'), { code: 'DB_BUSY' })

// Stop scheduling statements on an abandoned request. Never interrupt rollback.
function remaining() {
  const context = requests.getStore()
  if (!context) return 24000
  const ms = context.deadline - Date.now()
  if (context.closed || ms <= 0) throw unavailable()
  return ms
}

// Preserve legacy JSON arrays without materializing and stringifying the whole
// collection. Backpressure pauses mysql2. Never release a partially read query.
export async function streamRows(db, res, sql, values, format) {
  const connection = await db.getConnection()
  const abort = new AbortController()
  const cancel = () => abort.abort()
  let timer
  let complete = false
  try {
    if (res.destroyed) return
    const timeout = Math.min(16000, remaining())
    timer = setTimeout(cancel, timeout)
    res.once('close', cancel)
    const { signal } = abort
    const rows = connection.connection.execute({ sql, values, timeout }).stream({ signal })
    res.type('json')
    let buffer = '['
    let count = 0
    for await (const row of rows) {
      buffer += (count++ ? ',' : '') + JSON.stringify(format(row))
      if (buffer.length >= 32768) {
        if (!res.write(buffer)) await once(res, 'drain', { signal })
        buffer = ''
      }
    }
    complete = true
    console.info(JSON.stringify({
      event: 'legacy-read', id: res.get('X-Request-ID'), route: res.req.route.path, rows: count,
    }))
    res.end(buffer + ']')
  } catch (error) {
    if (res.headersSent || res.destroyed) res.destroy()
    else throw abort.signal.aborted ? unavailable() : error
  } finally {
    clearTimeout(timer)
    res.off('close', cancel)
    if (complete) connection.release()
    else connection.destroy()
  }
}

export function boundedPool(pool, waitMs = 3000) {
  pool.on('connection', connection => {
    connection.query('SET SESSION max_statement_time=15, innodb_lock_wait_timeout=8, lock_wait_timeout=8',
      error => { if (error) connection.destroy() })
  })

  async function getConnection() {
    const timeout = Math.min(waitMs, remaining())
    let timer
    let expired = false
    try {
      const connection = await Promise.race([
        pool.getConnection().then(value => {
          if (!expired) return value
          // A timed-out acquisition can still be dequeued later by mysql2.
          value.release()
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            expired = true
            reject(unavailable())
          }, timeout)
        }),
      ])
      for (const method of ['execute', 'query']) {
        const run = connection[method].bind(connection)
        connection[method] = async (sql, params) => {
          const options = typeof sql === 'string' ? { sql } : sql
          const timeout = Math.min(remaining(), options.timeout ?? 16000)
          try {
            return await run({ ...options, timeout }, params)
          } catch (error) {
            if (error.code === 'PROTOCOL_SEQUENCE_TIMEOUT') connection.destroy()
            throw error
          }
        }
      }
      return connection
    } catch (error) {
      if (error.message === 'Queue limit reached.') throw unavailable()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async function run(method, args) {
    const connection = await getConnection()
    try {
      return await connection[method](...args)
    } finally {
      connection.release()
    }
  }
  return {
    getConnection,
    query: (...args) => run('query', args),
    execute: (...args) => run('execute', args),
    end: () => pool.end(),
  }
}

const dependencies = new Set([
  'DB_BUSY', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_LOCK_WAIT_TIMEOUT', 'ER_LOCK_DEADLOCK',
  'ER_CON_COUNT_ERROR', 'ER_STATEMENT_TIMEOUT', 'ER_QUERY_INTERRUPTED',
])

export function handleFailure(error, req, res, next) {
  if (res.headersSent) return next(error)
  const send = (status, code, message) => res.status(status).json({
    code, error: message, requestId: res.get('X-Request-ID'),
  })
  if (error.publicMessage) return send(error.status, 'validation', error.publicMessage)
  if (error.status === 413) return send(413, 'size', 'Request too large. Send less data at once.')
  if (error.status === 400) return send(400, 'body', 'Invalid request body.')
  if (error.code === 'ER_DUP_ENTRY') return send(409, 'duplicate', 'This number is already in use.')
  if (['ER_ROW_IS_REFERENCED_2', 'ER_NO_REFERENCED_ROW_2'].includes(error.code)) {
    return send(409, 'linked', 'Related records prevent this change. Refresh and review the record.')
  }
  if (dependencies.has(error.code) || error.errno === 1969) {
    res.set('Retry-After', '3')
    return send(503, 'unavailable', 'Service temporarily unavailable. Check the record before retrying.')
  }
  return send(500, 'internal', 'Unexpected error. Check the record before retrying.')
}

export function lifecycle() {
  let draining = false
  let active = 0

  function track(req, res, next) {
    const id = randomUUID()
    res.set('X-Request-ID', id)
    const start = Date.now()
    const context = { deadline: start + 24000, closed: false }
    active++
    res.once('close', () => {
      active--
      context.closed = true
      const route = req.route?.path
      const write = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) &&
        !/\/(search|history|page|outcome)$/.test(route)
      if (res.statusCode >= 400 || write || !res.writableFinished) {
        // Only route templates, never URLs, request data, SQL or exception text.
        console.info(JSON.stringify({
          id, method: req.method, route: typeof route === 'string' ? route : 'request',
          status: res.writableFinished ? res.statusCode : 'disconnected', ms: Date.now() - start,
        }))
      }
    })
    if (draining && !['/api/health', '/api/tickets/outcome', '/api/signatures/ack',
      '/api/signatures/revoke', '/api/signatures/agreement-device'].includes(req.path) &&
      !(req.method === 'POST' && req.path === '/api/tickets')) {
      return res.status(503).json({ error: 'Service restarting. Reopen after restart and try again.' })
    }
    requests.run(context, next)
  }

  async function stop(server, signing, pools, graceMs = 60000) {
    if (draining) return
    draining = true
    const deadline = Date.now() + graceMs
    const limit = setTimeout(() => process.exit(1), graceMs + 30000)
    limit.unref()
    console.info('Shutdown requested. Waiting for active requests and temporary approvals.')
    while (active && Date.now() < deadline) await wait(100)
    signing?.shutdown()
    await new Promise(resolve => server.close(resolve))
    await Promise.all([...new Set(pools)].map(pool => pool.end()))
    console.info('Shutdown complete.')
  }
  return { track, stop }
}
