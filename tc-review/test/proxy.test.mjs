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

test('Private ticket history and agreement streams require the existing staff session', async () => {
  const key = randomBytes(32).toString('hex')
  const sha256 = createHash('sha256').update(key).digest('hex')
  const source = readFileSync(new URL('../../frontend/worker.js', import.meta.url), 'utf8')
    .replace(/^import access .*$/m, 'const access = ' + JSON.stringify({ sha256 }))
  const { default: worker } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
  const origin = 'https://local.test'
  const cookie = '__Host-itech=' + key
  const path = '/api/tickets/TEST?view=history'
  let calls = 0
  const env = {
    SIGNING_STAFF_KEY: randomBytes(32).toString('hex'),
    BACKEND: {
      async fetch(url, options) {
        calls++
        assert.equal(options.headers.Cookie, undefined)
        if (url.endsWith(path)) return Response.json({ creationSignature: [] })
        assert.equal(options.headers['X-Signing-Key'], env.SIGNING_STAFF_KEY)
        if (url.endsWith('/agreement-email') || url.endsWith('/agreement-device')) return new Response(null, { status: 204 })
        return new Response('{"type":"ready"}\n', { headers: { 'Content-Type': 'application/x-ndjson' } })
      },
    },
  }
  const read = headers => worker.fetch(new Request(origin + path, { headers }), env)
  const staff = (action, headers) => worker.fetch(new Request(origin + '/api/signatures/' + action, {
    method: 'POST', headers: { origin, ...headers },
  }), env)
  assert.equal((await read({})).status, 401)
  assert.equal((await staff('agreement', {})).status, 401)
  assert.equal((await staff('agreement-device', {})).status, 401)
  assert.equal((await staff('agreement', { cookie })).status, 403)
  assert.equal((await staff('agreement-email', { cookie, origin: 'https://other.test' })).status, 403)
  assert.equal(calls, 0)
  const history = await read({ cookie })
  assert.equal(history.status, 200)
  assert.equal(history.headers.get('Cache-Control'), 'no-store')
  const headers = { cookie, 'X-Signing-Intent': 'staff' }
  const stream = await staff('agreement', headers)
  assert.equal(stream.headers.get('Content-Type'), 'application/x-ndjson')
  assert.equal((await stream.json()).type, 'ready')
  assert.equal((await staff('agreement-email', headers)).status, 204)
  assert.equal((await staff('agreement-device', headers)).status, 204)
  assert.equal(calls, 4)
})

test('Readiness is private and record versions survive the staff proxy', async () => {
  const key = randomBytes(32).toString('hex')
  const sha256 = createHash('sha256').update(key).digest('hex')
  const source = readFileSync(new URL('../../frontend/worker.js', import.meta.url), 'utf8')
    .replace(/^import access .*$/m, 'const access = ' + JSON.stringify({ sha256 }))
  const { default: worker } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
  const origin = 'https://local.test'
  const cookie = '__Host-itech=' + key
  const env = {
    BACKEND: {
      async fetch(url, options) {
        if (url.endsWith('/ready')) return Response.json({ status: 'ready' })
        const headers = { 'X-Record-Version': 'next' }
        if (options.method === 'GET') {
          assert.equal(options.headers['X-Ticket-Generation'], 'job')
          return Response.json(null, { headers })
        }
        assert.equal(options.headers['X-Record-Version'], 'previous')
        return new Response(null, { status: 204, headers })
      },
    },
  }
  const call = (path, method, headers) =>
    worker.fetch(new Request(origin + '/api/' + path, { method, headers }), env)
  assert.equal((await call('ready', 'GET', {})).status, 401)
  assert.equal((await call('ready', 'GET', { cookie })).status, 200)
  const path = 'tickets/job/report'
  const current = await call(path, 'GET', { cookie, 'X-Ticket-Generation': 'job' })
  assert.equal(current.headers.get('X-Record-Version'), 'next')
  const headers = { cookie, origin, 'X-Record-Version': 'previous' }
  for (const method of ['PUT', 'PATCH']) {
    const result = await call(path, method, headers)
    assert.equal(result.status, 204)
    assert.equal(result.headers.get('X-Record-Version'), 'next')
  }
  assert.equal((await call('customers/1', 'PUT', headers)).status, 204)
})

test('Quotation and catalog proxy limits mutations to staff and relays record versions', async () => {
  const key = randomBytes(32).toString('hex')
  const sha256 = createHash('sha256').update(key).digest('hex')
  const source = readFileSync(new URL('../../frontend/worker.js', import.meta.url), 'utf8')
    .replace(/^import access .*$/m, 'const access = ' + JSON.stringify({ sha256 }))
  const { default: worker } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
  const origin = 'https://local.test'
  const cookie = '__Host-itech=' + key
  const env = {
    BACKEND: {
      async fetch(url, options) {
        if (['PUT', 'DELETE'].includes(options.method)) {
          assert.equal(options.headers['X-Record-Version'], 'previous')
        }
        return Response.json({}, { headers: { 'X-Record-Version': 'next' } })
      },
    },
  }
  const call = (path, method, headers) =>
    worker.fetch(new Request(origin + '/api/quotations' + path, { method, headers }), env)
  for (const [path, method] of [['', 'POST'], ['/search', 'POST'], ['/1', 'GET'], ['/1', 'PUT'], ['/1', 'DELETE']]) {
    assert.equal((await call(path, method, { origin })).status, 401)
    assert.equal((await call(path, method, { origin: 'https://other.test', cookie })).status, 403)
    const res = await call(path, method, { origin, cookie, 'X-Record-Version': 'previous' })
    if (path === '/1') assert.equal(res.headers.get('X-Record-Version'), 'next')
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
  }
  for (const resource of ['categories', 'types']) {
    for (const method of ['PUT', 'DELETE']) {
      const url = origin + '/api/products/' + resource + '/1'
      const headers = { origin, cookie, 'X-Record-Version': 'previous' }
      const response = await worker.fetch(new Request(url, { method, headers }), env)
      assert.equal(response.status, 200)
    }
  }
  assert.equal((await call('/1', 'PATCH', { origin, cookie })).status, 404)
  assert.equal((await call('/search', 'DELETE', { origin, cookie })).status, 404)
  assert.equal((await call('/search', 'GET', { origin, cookie })).status, 404)
})
