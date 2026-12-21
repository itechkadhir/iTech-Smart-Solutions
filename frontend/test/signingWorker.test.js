import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import worker from '../worker.js'
import access from '../access.json' with { type: 'json' }

test('only the authenticated private worker forwards signing actions and the live transfer', async () => {
  const key = randomBytes(32).toString('hex')
  access.sha256 = createHash('sha256').update(key).digest('hex')
  const origin = 'https://staff.example.test'
  const cookie = '__Host-itech=' + key
  let calls = 0
  const env = {
    SIGNING_STAFF_KEY: randomBytes(32).toString('hex'),
    BACKEND: {
      async fetch(url, options) {
        calls++
        assert.equal(options.headers.Cookie, undefined)
        assert.equal(options.headers['X-Signing-Key'], env.SIGNING_STAFF_KEY)
        return new Response('live', { headers: { 'Content-Type': 'application/x-ndjson' } })
      },
    },
  }
  const send = (action, headers) =>
    worker.fetch(
      new Request(origin + '/api/signatures/' + action, {
        method: 'POST',
        headers: {
          origin,
          'X-Signing-Intent': 'staff',
          'Content-Type': 'application/json',
          ...headers,
        },
        body: '{}',
      }),
      env,
    )
  assert.equal((await send('generate', {})).status, 401)
  assert.equal(
    (await send('revoke', { cookie, origin: 'https://sign.example.test' })).status,
    403,
  )
  assert.equal((await send('sign', { cookie })).status, 404)
  assert.equal(calls, 0)
  assert.equal((await send('pdf', { cookie })).status, 404)
  const stream = await send('generate', { cookie })
  assert.equal(await stream.text(), 'live')
  assert.equal(stream.headers.get('Cache-Control'), 'no-store')
  assert.equal(calls, 1)
})
