import assert from 'node:assert/strict'
import { test } from 'node:test'
import worker from '../signing/worker/worker.js'

const origin = 'https://sign.example.test'
const post = {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: 'synthetic' }),
}

test('agreement Worker rejects staff, unrelated paths and cross-origin actions before forwarding', async () => {
  let calls = 0
  const env = { AGREEMENTS: { fetch() { calls++ } } }
  for (const path of ['/', '/api/tickets', '/api/signatures/ack', '/assets/secret.json', '/sign/generate']) {
    for (const options of [undefined, post]) {
      const result = await worker.fetch(new Request(origin + path, options), env)
      assert.equal(result.status, 404)
    }
  }
  for (const headers of [{ ...post.headers, Origin: 'https://other.test' }, { Origin: origin }]) {
    const result = await worker.fetch(new Request(origin + '/sign/review', { ...post, headers }), env)
    assert.equal(result.status, 403)
  }
  assert.equal(calls, 0)
})

test('agreement Worker restricts forwarding and prevents caching or cookie leaks', async () => {
  for (const path of ['/sign/', '/assets/sign-example.js', '/sign/review', '/sign/correct', '/sign/sign']) {
    const action = /^\/sign\/\w/.test(path)
    let forwarded
    const env = {
      AGREEMENTS: {
        async fetch(url, options) {
          forwarded = { url, options }
          return new Response('ok', { headers: { 'Set-Cookie': 'test=1', 'Content-Security-Policy': "default-src 'self'" } })
        },
      },
    }
    const request = new Request(origin + path + '?ignored=1', action ? post : undefined)
    request.headers.set('Cookie', 'private=1')
    request.headers.set('Authorization', 'private')
    const result = await worker.fetch(request, env)
    assert.equal(result.status, 200)
    assert.equal(forwarded.url, 'http://127.0.0.1:3013' + path)
    assert.deepEqual(forwarded.options.headers, action ? post.headers : {})
    assert.equal(result.headers.get('Cache-Control'), 'no-store')
    assert.equal(result.headers.get('Set-Cookie'), null)
    assert.equal(result.headers.get('Content-Security-Policy'), "default-src 'self'")
  }
})
