import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { migrateService } from '../../backend/migrate.js'
import { boundedPool } from '../../backend/runtime.js'
import mysql from '../../backend/node_modules/mysql2/promise.js'

await stage(async ({ admin, host, serve, hostPool }) => {
  const [[server]] = await admin.query('SELECT DATABASE() AS db, @@port AS port')
  assert.equal(server.db, 'synthetic')
  assert.notEqual(Number(server.port), 3306)
  const { origin } = await serve(() => host.before(hostPool))
  async function call(path, method = 'GET', body, version) {
    const headers = { 'content-type': 'application/json' }
    if (version) headers['X-Record-Version'] = version
    const response = await fetch(origin + '/api/' + path, {
      method, headers, body: JSON.stringify(body),
    })
    return { status: response.status, data: response.status === 204 ? null : await response.json() }
  }

  const ledger = 'itech_schema_releases'
  const [[before]] = await admin.query('SELECT * FROM ??', [ledger])
  assert.equal(before.phase, 'verified')
  await admin.query("UPDATE ?? SET checksum = 'changed'", [ledger])
  await assert.rejects(migrateService(admin), /checksum/)
  await admin.query("UPDATE ?? SET checksum = ?, phase = 'core'", [ledger, before.checksum])
  await migrateService(admin)
  assert.equal((await admin.query('SELECT phase FROM ??', [ledger]))[0][0].phase, 'verified')
  assert.equal((await admin.query('SELECT COUNT(*) n FROM product_types'))[0][0].n, 142)
  await assert.rejects(hostPool.query('SELECT * FROM itech_schema_releases'), { code: 'ER_TABLEACCESS_DENIED_ERROR' })
  const [[dashboardIndex]] = await admin.query(
    "EXPLAIN SELECT status, MIN(date), COUNT(*) FROM tickets GROUP BY status, DATE(date)",
  )
  assert.equal(dashboardIndex.key, 'ix_ticket_dashboard')
  console.log('PASS migration checksum, checkpoint replay, catalog and restricted grants')

  const profile = (id, mobile) => ({
    customer: id, name: 'Fixture', contact: '', mobile, email: id + '@example.test', address: '', gst: '',
  })
  const add = async (id, name, mobile, email = '') => admin.execute(
    `INSERT INTO tickets (id, customer, name, contact, mobile, email, address, department,
       priority, requestType, product, brand, model, issue, date)
     VALUES (?, '', ?, '', ?, ?, '', 'IT', 'Normal', 'Project', '', '', '', 'Original', '2026-01-10')`,
    [id, name, mobile, email],
  )
  const remove = async serial => {
    const result = await call('customers/' + serial, 'DELETE', { deleteHistory: true })
    assert.equal(result.status, 204)
  }
  for (const mode of ['left', 'right', 'edit']) {
    const customers = [profile('left' + mode, '111'), profile('right' + mode, '222')]
    assert.equal((await call('customers/import', 'POST', { customers })).data.imported, 2)
    const { data } = await call('customers/search', 'POST', { history: true, paged: true })
    const [right, left] = data.rows
    await add('ambiguous-' + mode, 'Fixture', '111', right.email)
    await add('unique-' + mode, 'Fixture', '222')
    if (mode === 'edit') {
      const edit = { name: 'Updated', contact: '', mobile: '', email: '', gst: '', address: '' }
      assert.equal((await call('customers/' + left.serial, 'PUT', edit, left.editVersion)).status, 200)
    }
    const order = mode === 'right' ? [right, left] : [left, right]
    for (const row of order) await remove(row.serial)
    assert.equal((await call('tickets/ambiguous-' + mode)).status, 200)
    assert.equal((await call('tickets/unique-' + mode)).status, 404)
  }
  console.log('PASS disputed legacy jobs survive both deletion orders and profile edits')

  await add('version', 'Draft', '')
  const path = 'tickets/version'
  const ticket = (await call(path)).data
  const list = (await call('tickets/search', 'POST', { paged: true })).data
  assert.equal(list.rows.find(t => t.id === ticket.id).editVersion, ticket.editVersion)
  assert.equal((await call(path, 'DELETE', {})).status, 428)
  const changes = [{ issue: 'New issue' }, { address: 'New location' }]
  const writes = await Promise.all(changes.map(change =>
    call(path, 'PUT', { ...ticket, ...change }, ticket.editVersion)))
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409])
  const current = (await call(path)).data
  const winner = changes[writes.findIndex(r => r.status === 200)]
  for (const [field, value] of Object.entries(winner)) assert.equal(current[field], value)
  assert.equal((await call(path, 'PATCH', { status: 'Completed' }, ticket.editVersion)).status, 409)
  const line = { product: 'Router', quantity: 1, serials: ['AA'], brand: '', model: '', problem: '' }
  const edit = await call(path, 'PUT', { ...current, products: [line] }, current.editVersion)
  assert.equal(edit.status, 200)
  assert.equal((await call(path, 'DELETE', {}, current.editVersion)).status, 409)
  const detail = (await call(path)).data
  assert.deepEqual(detail.products[0].serials, ['AA'])
  const [a, b] = await Promise.all([
    call(path, 'PATCH', { status: 'Completed' }, detail.editVersion),
    call(path, 'PUT', { ...detail, issue: 'Latest' }, detail.editVersion),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  assert.equal((await call(path, 'DELETE', {}, detail.editVersion)).status, 409)
  console.log('PASS stale edits, product revision, status collision and stale delete')

  const settings = admin.connection.config
  const raw = mysql.createPool({
    host: '127.0.0.1', user: settings.user, password: settings.password, database: 'synthetic',
    port: server.port, connectionLimit: 1, queueLimit: 1,
  })
  const pool = boundedPool(raw, 150)
  try {
    const held = await pool.getConnection()
    const pending = assert.rejects(pool.query('SELECT 1'), { code: 'DB_BUSY' })
    await assert.rejects(pool.query('SELECT 1'), { code: 'DB_BUSY' })
    await pending
    held.release()
    const [[row]] = await pool.query('SELECT @@max_statement_time AS seconds')
    assert.equal(Number(row.seconds), 15)
    console.log('PASS queue cap, acquisition deadline, late release and statement limit')
  } finally {
    await pool.end()
  }
})
