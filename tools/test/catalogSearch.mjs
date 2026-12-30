import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { registerCatalog } from '../../backend/products/master.js'
import { ensureCatalogSearchIndexes } from '../../backend/products/migration.js'
import { catalogVersion } from '../../backend/recordVersions.js'
import { recordPageSize } from '../../shared/recordOptions.mjs'

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const defaults = { term: '', department: '', batch: 1, descending: false, includeCounts: true }

// Reference the previous in-memory filter on a small, catalog-ordered fixture.
function expected(rows, otherSize, tab, request) {
  const { term, department, batch, descending, catalogOrder, includeCounts } = request
  const matches = rows.filter(item => (!department || item.department === department) &&
    (item.name.toLowerCase().includes(term) || item.classificationCode?.includes(term)))
  if (!catalogOrder) matches.sort((a, b) => order.compare(a.name, b.name) * (descending ? -1 : 1))
  const page = {
    total: matches.length,
    departments: [...new Set(rows.map(r => r.department).filter(Boolean))].sort(order.compare),
    rows: matches.slice((batch - 1) * recordPageSize, batch * recordPageSize),
  }
  if (includeCounts) {
    page[tab] = rows.length
    page[tab === 'products' ? 'services' : 'products'] = otherSize
  }
  return page
}

// Track results crossing the database boundary, including any intermediate ID list.
function searchClient(connection) {
  const routes = new Map()
  const app = { post: (path, handler) => routes.set(path, handler), get() {}, put() {}, delete() {} }
  let sizes
  const counted = {
    async query(...args) {
      const result = await connection.query(...args)
      sizes.push(result[0].length)
      return result
    },
  }
  registerCatalog(app, counted, { check: assert.ok })
  return async (tab, body) => {
    sizes = []
    let page
    await routes.get('/api/' + tab + '/search')({ body }, { json: reply => { page = reply } })
    assert.ok(page.rows.length <= recordPageSize)
    assert.ok(sizes.length <= 4)
    assert.ok(sizes.every(size => size <= Math.max(page.departments.length + 1, recordPageSize)),
      'Query returned more than a page or one summary per department')
    return page
  }
}

async function fixtures(db, table, service) {
  const data = Array.from({ length: 48 }, (_, i) => [
    (i < 32 ? 'Model ' : 'Switch ') + (i % 16), ['IT', 'Retail', 'it'][Math.floor(i / 16)],
    i % 7 + (i >= 32 ? 1 : 0), i % 2, String(900000 + i), null,
  ])
  for (const name of ['Model 002', 'Caf\u00e9', 'A_B', '100%', "O'Brien", 'Rack\\2', 'Model 2A']) {
    data.push([name, 'Lab 12', 7, 1, '000123', null])
  }
  data.push(['Legacy', '', 1, 0, null, null], ['Removed', 'Hidden', 0, 1, '999999', '2020-01-01'])
  if (service) data.push(['Repair', 'Lab 2', 4, 1, '9987', null])
  await db.query(`INSERT INTO ?? (name, department, displayOrder, active, classificationCode,
    deletedAt, classificationType, description) VALUES ?`, [
    table, data.map((row, i) => [...row, row[4] && (service ? 'SAC' : 'HSN'), 'Detail ' + i]),
  ])
  const [rows] = await db.query(`SELECT id, name, description, displayOrder, active, createdAt,
    updatedAt, classificationCode, classificationType, department, productGroup
    FROM ?? WHERE deletedAt IS NULL ORDER BY displayOrder, name, id`, [table])
  for (const row of rows) row.editVersion = catalogVersion(row)
  return rows
}

await stage(async ({ admin, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await admin.query('DELETE FROM products')
  const search = searchClient(hostPool)
  assert.deepEqual(await search('products', defaults), expected([], 0, 'products', defaults))
  const products = await fixtures(admin, 'products', false)
  const services = await fixtures(admin, 'service_catalog', true)
  await ensureCatalogSearchIndexes(admin)
  for (const [tab, rows, other] of [['products', products, services], ['services', services, products]]) {
    const tests = [
      ...['%', '_', '\\', "'", "' or 1=1 --", 'caf\u00e9', 'cafe', '0001', '90002', '9987', '999999', 'model 1'].map(term => ({ term })),
      ...['IT', 'it', 'It', 'Retail', 'Hidden', 'Lab 2'].map(department => ({ department })),
      { term: 'model', department: 'IT', batch: 2 }, { batch: 4294967295 }, { includeCounts: false },
    ]
    for (const sort of [{ catalogOrder: true, descending: true }, {}, { descending: true }]) {
      for (let batch = 1; batch <= Math.ceil(rows.length / recordPageSize) + 1; batch++) {
        tests.push({ ...sort, batch })
      }
    }
    for (const test of tests) {
      const request = { ...defaults, ...test }
      assert.deepEqual(await search(tab, request), expected(rows, other.length, tab, request))
    }
    console.log('PASS', tab, tests.length, 'searches with stable pages, versions, filters and counts')
  }
  if (!process.argv.includes('--large')) return
  await admin.query('DELETE FROM products')
  for (let i = 0; i < 50000; i += 500) {
    const batch = Array.from({ length: 500 }, (_, j) => {
      const n = i + j
      return ['Model ' + (n % 5000) + ' Sensor ' + Math.floor(n / 5000),
        'Dept ' + (n % 10), 'P4C', (n * 1531) % 50000, String(810000 + n), 'HSN']
    })
    await admin.query(`INSERT INTO products (name, department, description, displayOrder,
      classificationCode, classificationType) VALUES ?`, [batch])
  }
  await admin.query('ANALYZE TABLE products')
  for (const [label, params, total] of [
    ['first', {}, 50000], ['department', { department: 'Dept 5' }, 5000],
    ['name', { term: 'sensor 3' }, 5000], ['code', { term: '830011' }, 1],
    ['natural', { catalogOrder: false }, 50000], ['deep', { batch: 3500 }, 50000],
  ]) {
    const times = []
    for (let run = 0; run < 6; run++) {
      const start = performance.now()
      const page = await search('products', { ...defaults, catalogOrder: true, ...params })
      if (run) times.push(performance.now() - start)
      assert.equal(page.total, total)
      assert.equal(page.rows.length, Math.min(total, recordPageSize))
    }
    console.log('PASS 50,000 products', label, 'median ms', times.sort((a, b) => a - b)[2].toFixed(1))
  }
})
