import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker, { signingWorker } from '../../frontend/worker.local.js'
import limited from '../../frontend/worker.dev.js'
import demo from '../../frontend/worker.demo.js'

const origin = 'http://127.0.0.1:4173'
const request = (path, init) => new Request(origin + path, init)
const post = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }

test('demo is isolated from the original limited entry point', async () => {
  const file = new URL('../../frontend/wrangler.dev.jsonc', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).main, './worker.network.js')
  let calls = 0
  const binding = { fetch() { calls++; return Response.json({}) } }
  for (const [path, options] of [
    ['/api/customers'], ['/api/tickets'], ['/api/signatures/generate', post],
    ['/api/quotations/1/email', post], ['/api/tickets/1', { method: 'DELETE' }],
  ]) {
    const reply = await limited.fetch(request(path, options), { BACKEND: binding })
    assert.equal(reply.status, 503)
  }
  assert.equal(calls, 0)
})

test('public routes require the exact development hostname and a marked demo response', async () => {
  const host = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
  const calls = []
  const env = { BACKEND: { fetch(target) {
    calls.push(target)
    return Response.json({ source: 'unmarked' })
  } } }
  assert.equal((await demo.fetch(request('/api/tickets'), env)).status, 404)
  assert.equal((await demo.fetch(new Request(host + '/_itech-demo/v1/api/customers'), {
    ...env, ASSETS: { fetch: () => new Response(null, { status: 404 }) },
  })).status, 404)
  assert.equal(calls.length, 0)
  for (const [path, options] of [
    ['/api/customers'], ['/api/tickets/DEMO-0001', { ...post, method: 'DELETE' }],
    ['/api/quotations/123/email', post], ['/sign/review', post],
  ]) {
    const response = await demo.fetch(new Request(host + path, options), env)
    assert.equal(calls.at(-1), 'http://demo.itech.invalid:3101/_itech-demo/v1' + path)
    assert.equal(response.status, 503)
    assert.doesNotMatch(await response.text(), /unmarked/)
  }
  assert.equal(calls.length, 4)
})

test('only local requests reach explicitly supported methods on the correct listener', async () => {
  let calls = 0
  const binding = { fetch() { calls++; return Response.json({}) } }
  const env = { BACKEND: binding, SIGNING: binding, ASSETS: binding }
  for (const [entry, input, status] of [
    [worker, new Request('https://dev.example.invalid/api/customers'), 403],
    [worker, request('/api/products', { headers: { Origin: 'https://example.invalid' } }), 403],
    [worker, request('/api/tickets', { ...post, headers: { ...post.headers, 'Sec-Fetch-Site': 'cross-site' } }), 403],
    [worker, request('/api/quotations', { method: 'POST', body: 'text' }), 403],
    [worker, request('/api/customers/1', post), 404],
    [worker, request('/api/unknown'), 404],
    [worker, request('/sign/review', post), 404],
    [signingWorker, request('/api/tickets'), 404],
    [signingWorker, request('/api/customers/1/delete-impact'), 404],
    [signingWorker, request('/api/tickets/iTSS2026-2027%2F0001SE/delete-impact'), 404],
    [worker, request('/api/customers/1/delete-impact', post), 404],
    [signingWorker, request('/api/signatures/ticket-approval', post), 404],
    [signingWorker, request('/sign/warranty/revoke', post), 404],
    [signingWorker, request('/index.html'), 404],
  ]) assert.equal((await entry.fetch(input, env)).status, status)
  assert.equal(calls, 0)
})

test('service catalog routes use the staff API only', async () => {
  const calls = []
  const env = { BACKEND: { fetch(url, options) {
    calls.push([url, options.method])
    return Response.json({})
  } } }
  for (const [suffix, method] of [['/search','POST'], ['/import','POST'], ['','POST'], ['/42','PUT'], ['/42','DELETE']]) {
    const path = '/api/services' + suffix
    assert.equal((await signingWorker.fetch(request(path, { ...post, method }), env)).status, 404)
    assert.equal((await worker.fetch(request(path, { ...post, method }), env)).status, 200)
    assert.deepEqual(calls.at(-1), ['http://127.0.0.1:3101' + path, method])
  }
  assert.equal(calls.length, 5)
})

test('ticket approval sends use the staff API only', async () => {
  const path = '/api/signatures/ticket-approval'
  const input = request(path, { ...post, headers: { ...post.headers, 'X-Signing-Intent': 'staff' } })
  const reply = await worker.fetch(input, {
    BACKEND: {
      async fetch(url, options) {
        assert.equal(url, 'http://127.0.0.1:3101' + path)
        assert.equal(options.headers.get('X-Signing-Intent'), 'staff')
        return new Response(null, { status: 204 })
      },
    },
  })
  assert.equal(reply.status, 204)
})

test('encoded ticket numbers, query, revisions and conflict responses survive forwarding', async () => {
  const path = '/api/tickets/iTSS2026-2027%2F0001SE/report?editor=1'
  const input = request(path, {
    method: 'PUT', body: '{"action":"test"}',
    headers: { ...post.headers, 'X-Record-Version': 'old', Cookie: 'other=secret',
      'X-Signing-Key': 'ignored', Authorization: 'ignored' },
  })
  const reply = await worker.fetch(input, {
    BACKEND: {
      async fetch(url, options) {
        assert.equal(url, 'http://127.0.0.1:3101' + path)
        assert.equal(options.method, 'PUT')
        assert.equal(options.headers.get('X-Record-Version'), 'old')
        for (const name of ['Cookie', 'X-Signing-Key', 'Authorization']) assert.ok(!options.headers.has(name))
        assert.equal(await new Response(options.body).text(), '{"action":"test"}')
        return Response.json({ error: 'changed' }, { status: 409, headers: { 'Set-Cookie': 'other=secret' } })
      },
    },
  })
  assert.equal(reply.status, 409)
  assert.deepEqual(await reply.json(), { error: 'changed' })
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  assert.equal(reply.headers.get('set-cookie'), null)
})

test('failure and redirect responses cannot send clients to a different server', async () => {
  const input = request('/api/tickets')
  assert.equal((await worker.fetch(input, {})).status, 503)
  const unavailable = await worker.fetch(input, { BACKEND: { fetch() { throw Error('private details') } } })
  assert.equal(unavailable.status, 503)
  assert.doesNotMatch(await unavailable.text(), /private details/)
  const redirect = await worker.fetch(input, { BACKEND: { fetch: () => Response.redirect('https://example.invalid') } })
  assert.equal(redirect.status, 502)
  assert.equal(redirect.headers.get('Location'), null)
})

test('customer signing streams retain cancellation and security headers', async () => {
  const controller = new AbortController()
  const input = request('/sign/review', { ...post, signal: controller.signal })
  let signal
  const response = await signingWorker.fetch(input, {
    SIGNING: {
      fetch(url, options) {
        assert.equal(url, 'http://127.0.0.1:3112/sign/review')
        signal = options.signal
        return new Response(null, { status: 204, headers: { 'X-Frame-Options': 'DENY' } })
      },
    },
  })
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY')
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
  controller.abort()
  assert.equal(signal.aborted, true)
})
