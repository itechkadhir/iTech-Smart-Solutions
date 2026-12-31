import assert from 'node:assert/strict'
import { request } from 'node:http'
import { Readable } from 'node:stream'
import { stage, grantTeamTables } from './stage.mjs'
import { prepareR2Storage } from './tcR2Stage.mjs'
import { migrate, migrateDevelopmentR2 } from '../../backend/tc/migration.mjs'
import { withNetwork } from '../../backend/networkBridge.js'
import worker from '../../frontend/worker.network.js'

const origin = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
const client = '192.0.2.11'
const other = '203.0.113.1'

// Connect the Worker to an isolated stage host, preserving the VPC Host header.
function binding(port) {
  return {
    async fetch(input, init) {
      const url = new URL(input)
      assert.equal(url.hostname, 'staff.itech.invalid')
      assert.ok(url.pathname.startsWith('/_itech-staff/v1/'))
      const headers = Object.fromEntries(init.headers)
      headers.host = url.host
      const data = init.body && Buffer.from(await new Response(init.body).arrayBuffer())
      if (data) headers['content-length'] = data.length
      return new Promise((resolve, reject) => {
        const call = request({
          hostname: '127.0.0.1', port, method: init.method, headers,
          path: url.pathname + url.search,
        }, res => {
          if (res.statusCode === 204) res.resume()
          resolve(new Response(res.statusCode === 204 ? null : Readable.toWeb(res), {
            status: res.statusCode, headers: res.headers,
          }))
        })
        call.on('error', reject)
        call.end(data)
      })
    },
  }
}

await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  let allowed = client
  const local = await serve(() =>
    withNetwork(host.team(hostPool, { pool: featurePool, port: 3101 }), null, () => allowed))
  const env = {
    BACKEND: binding(new URL(local.origin).port),
    ASSETS: { fetch: () => new Response('asset') },
  }
  function remote(path, options = {}, address = client) {
    const req = new Request(origin + path, {
      ...options,
      headers: { 'CF-Connecting-IP': address, ...options.headers },
    })
    return worker.fetch(Object.assign(req, { cf: {} }), env)
  }
  const write = (method, data, headers) => ({
    method, body: JSON.stringify(data),
    headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...headers },
  })
  for (const path of ['/', '/assets/test.js', '/api/health', '/api/worker-health',
    '/api/customers', '/api/tickets', '/api/tc/availability', '/api/amc-terms', '/sign/']) {
    const spoof = { headers: { 'X-iTech-Edge-Address': client, 'X-Forwarded-For': client } }
    assert.equal((await remote(path, spoof, other)).status, 403, path)
  }
  assert.equal((await remote('/', { headers: { 'CF-Worker': 'example.invalid' } })).status, 403)
  assert.equal((await remote('/')).status, 200)
  assert.equal((await remote('/api/health')).status, 200)
  assert.equal((await remote('/api/amc-terms')).headers.get('content-type'), 'application/pdf')
  assert.equal((await remote('/api/products', write('POST', {}, { Origin: 'https://example.invalid' }))).status, 403)
  assert.equal((await remote('/api/products', write('POST', {}, { 'Sec-Fetch-Site': '' }))).status, 403)
  assert.equal((await remote('/api/products', write('POST', {}), other)).status, 403)
  console.log('PASS disallowed IP, spoofed forwarding headers, origin and method protections')

  allowed = '2001:db8::42'
  assert.equal((await remote('/api/health', {}, allowed)).status, 200)
  assert.equal((await remote('/api/health', {}, '2001:db8::43')).status, 403)
  assert.equal((await remote('/api/health', {}, client)).status, 403)

  allowed = 'all-networks'
  for (const address of [other, '2001:db8::42']) {
    for (const path of ['/', '/api/health', '/api/customers', '/api/tickets']) {
      assert.equal((await remote(path, {}, address)).status, 200, path)
    }
  }
  assert.equal((await remote('/', {}, 'invalid')).status, 403)
  assert.equal((await remote('/api/products', write('POST', {}, { Origin: 'https://example.invalid' }), other)).status, 403)
  console.log('PASS all-network IPv4 and IPv6 access, origin checks retained')

  const name = 'Network test product'
  const item = { name, description: '', displayOrder: 0, active: true, hsnCode: '1234' }
  const create = await remote('/api/products', write('POST', item), other)
  assert.equal(create.status, 201)
  const { id } = await create.json()
  allowed = client
  assert.equal((await remote('/api/products', write('POST', item), other)).status, 403)
  const query = { term: name.toLowerCase(), descending: false, batch: 1 }
  const search = write('POST', query, { Origin: 'http://127.0.0.1:5173' })
  const localItem = async () => (await (await fetch(local.origin + '/api/products/search', search)).json()).rows[0]
  const row = await localItem()
  assert.equal(row.id, id)
  const path = '/api/products/' + id
  const update = write('PUT', { ...item, description: 'Local edit' }, {
    Origin: 'http://127.0.0.1:5173', 'X-Record-Version': row.editVersion,
  })
  assert.equal((await fetch(local.origin + path, update)).status, 200)
  const edited = (await (await remote('/api/products/search', write('POST', query))).json()).rows[0]
  assert.equal(edited.description, 'Local edit')
  assert.equal((await remote(path, write('DELETE', {}, { 'X-Record-Version': row.editVersion }))).status, 409)
  assert.equal((await remote(path, write('DELETE', {}, { 'X-Record-Version': edited.editVersion }))).status, 204)
  assert.equal(await localItem(), undefined)
  console.log('PASS shared API in both directions, revision conflicts and deletion in temporary database')

  const session = await remote('/api/tc/availability')
  const cookie = session.headers.get('set-cookie')
  assert.match(cookie, /Secure/)
  const policy = await session.json()
  const headers = { Cookie: cookie.split(';')[0], 'X-TC-Binding': policy.binding }
  assert.equal((await remote('/api/tc/state', { headers })).status, 200)
  const body = { expectedRevision: 0, action: { type: 'new-list', id: 'work', name: 'Work' } }
  assert.equal((await remote('/api/tc/state', write('POST', body, headers))).status, 403)
  headers['X-CSRF-Token'] = policy.csrf
  assert.equal((await remote('/api/tc/state', write('POST', body, headers))).status, 200)
  allowed = client
  assert.equal((await remote('/api/health', {}, other)).status, 403)
  for (const setting of ['', 'invalid', 'all-network', 'ALL-NETWORKS', '192.0.2.0/24']) {
    allowed = setting
    assert.equal((await remote('/api/health')).status, 403)
  }
  allowed = ''
  assert.equal((await remote('/api/tc/state', { headers })).status, 403)
  assert.equal((await fetch(local.origin + '/api/health')).status, 200)
  console.log('PASS task sessions, CSRF and access revocation without interrupting the local app')

  // Upgrade a populated board. The real development setup must reject this test database.
  allowed = client
  const task = {
    type: 'add-task', id: 'before', title: 'Existing task', notes: '', listId: 'work',
    scope: 'work', priority: 'normal', due: null, schedule: null, repeat: 'none',
  }
  const post = (revision, action, auth) =>
    remote('/api/tc/state', write('POST', { expectedRevision: revision, action }, auth))
  assert.equal((await post(1, task, headers)).status, 200)
  await assert.rejects(migrateDevelopmentR2(admin, { enabled: true }), /local iTech development/)
  await prepareR2Storage(admin, hostPool, featurePool)
  const shared = await serve(() =>
    withNetwork(host.team(hostPool, {
      pool: featurePool, port: 3101, r2: 'true', sharedDevelopment: true,
    }), null, () => allowed))
  env.BACKEND = binding(new URL(shared.origin).port)
  assert.equal((await remote('/api/tc/state', { headers })).status, 403)

  async function connect(fetchAvailability) {
    const response = await fetchAvailability()
    const policy = await response.json()
    assert.equal(policy.r2, true)
    return {
      Cookie: response.headers.get('set-cookie').split(';')[0],
      'X-TC-Binding': policy.binding, 'X-CSRF-Token': policy.csrf,
    }
  }
  const edge = await connect(() => remote('/api/tc/availability'))
  const direct = await connect(() => fetch(shared.origin + '/api/tc/availability'))
  const state = async () => (await fetch(shared.origin + '/api/tc/state', { headers: direct })).json()
  const original = await state()
  assert.equal(original.tasks[0].id, 'before')
  assert.equal(original.revision, 2)
  const reminder = { type: 'set-reminder', id: 'before', date: '2028-02-29', minute: 600 }
  assert.equal((await post(2, reminder, { ...edge, 'X-CSRF-Token': 'bad' })).status, 403)
  assert.equal((await post(2, { ...reminder, board: 'override' }, edge)).status, 400)
  assert.equal((await post(2, reminder, edge)).status, 200)
  assert.equal((await post(2, reminder, edge)).status, 409)
  assert.equal((await state()).tasks[0].reminder.minute, 600)
  const schedule = { date: reminder.date, start: 1410, duration: 90 }
  const hold = { type: 'save-hold', id: 'hold', title: 'Test', schedule }
  const created = await fetch(shared.origin + '/api/tc/state',
    write('POST', { expectedRevision: 3, action: hold }, { ...direct, Origin: 'http://127.0.0.1:5173' }))
  assert.equal(created.status, 200)
  const star = await post(4, { type: 'set-star', id: 'before', star: true }, edge)
  assert.equal(star.status, 200)
  const updated = await star.json()
  assert.deepEqual(updated.stars, ['before'])
  assert.deepEqual(updated.holds[0].schedule, schedule)
  assert.deepEqual((await state()).stars, [])
  const old = await (await fetch(local.origin + '/api/tc/state', { headers })).json()
  assert.deepEqual(old.tasks, original.tasks)
  assert.equal(old.holds, undefined)
  assert.equal((await state()).holds.length, 1)
  console.log('PASS shared development R2, existing tasks, reminders, independent stars, holds and R1 rollback')
})
