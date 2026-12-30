import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../../frontend/worker.signing.js'

const origin = 'https://itech-sign-dev.nitheenkumar042.workers.dev'
const post = {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
  body: '{"token":"test"}',
}

test('customer Worker serves the review page, terms and permitted signing requests only', async () => {
  for (const path of ['/sign/', '/sign/?terms=service', '/sign/?terms=warranty', '/sign/?terms=amc',
    '/sign/warranty-terms.pdf', '/assets/sign-app.js', '/sign/review', '/sign/correct', '/sign/sign',
    '/sign/warranty/review', '/sign/warranty/sign']) {
    const sending = /\/(review|correct|sign)$/.test(path)
    const request = new Request(origin + path, sending ? post : {})
    request.headers.set('Cookie', 'staff=private')
    request.headers.set('Authorization', 'private')
    const seen = []
    const SIGNING = {
      async fetch(url, init) {
        seen.push([new URL(url).pathname + new URL(url).search, init.method, init.headers.has('cookie'), init.headers.has('authorization')])
        return new Response('customer', { headers: { 'Set-Cookie': 'private=1', 'Content-Security-Policy': "default-src 'self'" } })
      },
    }
    const reply = await worker.fetch(request, { SIGNING })
    assert.equal(reply.status, 200)
    assert.deepEqual(seen, [[path, request.method, false, false]])
    assert.equal(reply.headers.get('Set-Cookie'), null)
    assert.equal(reply.headers.get('Content-Security-Policy'), "default-src 'self'")
    assert.match(reply.headers.get('Cache-Control'), /no-store/)
    assert.equal(reply.headers.get('Referrer-Policy'), 'no-referrer')
  }
})

test('customer Worker rejects staff, arbitrary routes, query tokens and cross-origin submissions', async () => {
  let calls = 0
  const forbidden = { fetch() { calls++; return new Response('unexpected') } }
  const env = { BACKEND: forbidden, ASSETS: forbidden, SIGNING: forbidden }
  const requests = ['/', '/api/customers', '/api/health', '/api/tickets', '/api/signatures/generate',
    '/_itech-staff/v1/api/customers', '/sign/?token=bad', '/sign/?terms=unknown',
    '/sign/?terms=service&token=test', '/sign/other', '/assets/../api/health',
    '/sign/review', '/assets/secret.txt?token=x'].map(path => new Request(origin + path))
  requests.push(new Request('https://example.org/sign/'), new Request(origin + '/api/signatures/email', post),
    new Request(origin + '/sign/', { headers: { 'CF-Worker': 'example.invalid' } }),
    new Request(origin + '/sign/review', { ...post, headers: { ...post.headers, Origin: 'https://example.org' } }),
    new Request(origin + '/sign/sign', { ...post, method: 'PUT' }))
  for (const request of requests) {
    const reply = await worker.fetch(request, env)
    assert.ok([403, 404].includes(reply.status))
    assert.equal(reply.headers.get('X-Frame-Options'), 'DENY')
    assert.match(reply.headers.get('Cache-Control'), /no-store/)
  }
  assert.equal(calls, 0)
})
