import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

test('Team proxy checks the host session and only relays the team cookie', async () => {
  const key = randomBytes(32).toString('hex')
  const sha256 = createHash('sha256').update(key).digest('hex')
  const source = readFileSync(
    new URL('../../frontend/worker.js', import.meta.url),
    'utf8',
  ).replace(/^import access .*$/m, 'const access = ' + JSON.stringify({ sha256 }))
  const { default: worker } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
  const origin = 'https://local.test'
  const session = 'itech_tc=' + randomUUID()
  let calls = 0
  const env = {
    BACKEND: {
      async fetch(url, options) {
        calls++
        assert.equal(options.headers.Cookie, session)
        assert.equal(options.headers.Origin, 'http://127.0.0.1:3001')
        assert.equal(options.headers['X-TC-Binding'], 'binding')
        assert.equal(options.headers['X-CSRF-Token'], 'csrf')
        return Response.json({}, { headers: { 'Set-Cookie': session } })
      },
    },
  }
  const call = (headers) =>
    worker.fetch(new Request(origin + '/api/tc/availability', { headers }), env)
  assert.equal((await call({ cookie: session })).status, 401)
  const cookie = '__Host-itech=' + key + '; other=test; ' + session
  assert.equal((await call({ cookie, origin: 'https://other.test' })).status, 403)
  assert.equal(calls, 0)
  const res = await call({
    cookie,
    origin,
    'X-TC-Binding': 'binding',
    'X-CSRF-Token': 'csrf',
  })
  assert.equal(res.status, 200)
  assert.equal(
    res.headers.get('set-cookie'),
    session + '; Path=/api/tc; HttpOnly; Secure; SameSite=Strict',
  )
  assert.equal(calls, 1)
})
