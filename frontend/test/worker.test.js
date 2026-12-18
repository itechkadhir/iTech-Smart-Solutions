import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import access from '../access.json' with { type: 'json' }
import worker from '../worker.js'

const origin = 'https://example.test'
const key = randomBytes(32).toString('hex')
// This fixture replaces only the in-memory JSON module in this test process.
access.sha256 = createHash('sha256').update(key).digest('hex')

function call(path, options, env = {}) {
  return worker.fetch(new Request(origin + '/api/' + path, options), env)
}

function open(link) {
  return call('session', { method: 'POST', headers: { origin, 'X-iTech-Link': link } })
}

test('a private link is required before reaching customer or ticket data', async () => {
  assert.equal((await open('wrong')).status, 401)
  for (const path of ['customers', 'tickets', 'tickets/123/report', 'customers/1/history']) {
    assert.equal((await call(path)).status, 401)
  }
})

test('link sessions support JSON operations, reject cross-site writes and expire on rotation', async () => {
  const session = await open(key)
  assert.equal(session.status, 204)
  const setCookie = session.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/)
  const cookie = setCookie.split(';')[0]
  const headers = { cookie, origin, 'Content-Type': 'application/json' }
  const env = {
    BACKEND: {
      async fetch(url, options) {
        assert.equal(url, 'http://127.0.0.1:3001/api/tickets/123/report')
        assert.equal(options.redirect, 'manual')
        assert.equal(options.method, 'PUT')
        assert.deepEqual(options.headers, { 'Content-Type': 'application/json' })
        assert.equal(await new Response(options.body).text(), '{}')
        return new Response(null, { status: 204 })
      },
    },
  }
  const update = { method: 'PUT', headers, body: '{}' }
  assert.equal((await call('tickets/123/report', update, env)).status, 204)
  const foreign = { ...update, headers: { ...headers, origin: 'https://other.test' } }
  assert.equal((await call('tickets/123/report', foreign, env)).status, 403)
  const previous = access.sha256
  try {
    access.sha256 = 'rotated'
    assert.equal((await call('customers', { headers })).status, 401)
    assert.equal((await open(key)).status, 401)
  } finally {
    access.sha256 = previous
  }
})
