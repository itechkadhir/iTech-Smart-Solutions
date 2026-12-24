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

test('catalog access requires a staff session and only forwards existing product routes', async () => {
  const session = await open(key)
  const cookie = session.headers.get('set-cookie').split(';')[0]
  const headers = { cookie, origin, 'Content-Type': 'application/json' }
  const env = {
    BACKEND: {
      async fetch(url, options) {
        assert.equal(options.headers.Cookie, undefined)
        return Response.json({ path: new URL(url).pathname, method: options.method,
          version: new Headers(options.headers).get('X-Record-Version') })
      },
    },
  }
  assert.equal((await call('products?view=master')).status, 401)
  assert.equal((await call('products?view=master', { headers }, env)).status, 200)
  for (const resource of ['categories', 'types']) {
    const path = 'products/' + resource
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const endpoint = method === 'POST' ? path : path + '/123'
      const options = { method, headers: { ...headers, 'X-Record-Version': 'fixture' }, body: '{}' }
      const response = await call(endpoint, options, env)
      assert.deepEqual(await response.json(), {
        path: '/api/' + endpoint, method, version: method === 'POST' ? null : 'fixture',
      })
      assert.equal((await call(endpoint, { ...options, headers: { origin } }, env)).status, 401)
      const foreign = { ...headers, origin: 'https://other.test' }
      assert.equal((await call(endpoint, { ...options, headers: foreign }, env)).status, 403)
    }
    assert.equal((await call(path, { method: 'DELETE', headers }, env)).status, 404)
  }
  assert.equal((await call('products/unknown', { headers }, env)).status, 404)
})
