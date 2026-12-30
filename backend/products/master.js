import { catalogDepartment } from './ticketDepartment.js'
import { recordPageSize } from '../../shared/recordOptions.mjs'
import { importProducts, productFields } from './import.js'
import { catalogVersion, checkVersion, transaction } from '../recordVersions.js'

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const unsigned = value => Number.isInteger(value) && value >= 0 && value <= 4294967295

function setCatalogVersion(row) {
  if (!row.brand) delete row.brand
  row.editVersion = catalogVersion(row)
}

export function registerCatalog(app, db, { check, read }) {
  app.get('/api/products', async (req, res) => {
    if (req.query.ticketDepartment !== undefined) {
      const department = catalogDepartment(req.query.ticketDepartment)
      check(department, 'Select a ticket department.')
      const [products] = await db.execute(
        'SELECT id, name, brand FROM products WHERE department = ? AND active = 1 AND deletedAt IS NULL ORDER BY displayOrder, name, id',
        [department],
      )
      for (const row of products) if (!row.brand) delete row.brand
      return res.json({ products })
    }
    const master = req.query.view === 'master'
    const quotation = req.query.view === 'quotation'
    const [products] = await db.query(`
      SELECT id, name, brand
        ${quotation ? ", CASE WHEN classificationType = 'HSN' THEN classificationCode END AS hsn" : ''}
        ${master ? ', description, displayOrder, active, createdAt, updatedAt, classificationCode, classificationType, department, productGroup' : ', department'}
      FROM products WHERE deletedAt IS NULL
        ${master ? '' : 'AND active = 1'}
      ORDER BY displayOrder, name, id
    `)
    if (master) {
      products.forEach(setCatalogVersion)
    } else {
      const names = new Set()
      const repeated = new Set()
      for (const row of products) {
        if (!row.brand) delete row.brand
        const name = row.name.toLowerCase()
        if (names.has(name)) repeated.add(name)
        names.add(name)
      }
      for (const row of products) {
        if (!repeated.has(row.name.toLowerCase()) || !row.department) delete row.department
      }
    }
    res.json({ products })
  })

  registerMaster(app, db, { check, read }, false)
  registerMaster(app, db, { check, read }, true)
}

function registerMaster(app, db, { check, read }, service) {
  const path = service ? '/api/services' : '/api/products'
  const table = service ? 'service_catalog' : 'products'
  const label = service ? 'service' : 'product'
  app.post(path + '/search', async (req, res) => {
    const { term, descending, batch, department = '', catalogOrder = false } = req.body ?? {}
    check(typeof department === 'string' && typeof catalogOrder === 'boolean', 'Invalid product filter.')
    check(typeof term === 'string' && typeof descending === 'boolean' && unsigned(batch) && batch > 0,
      'Invalid product search.')

    // Keep the department menu and tab counts independent of the page filter.
    // Binary LOCATE treats %, _ and backslashes literally and preserves accents.
    const match = term
      ? '(LOCATE(BINARY ?, BINARY LOWER(name)) > 0 OR LOCATE(BINARY ?, BINARY classificationCode) > 0)'
      : ''
    const terms = term ? [term, term] : []
    const offset = (batch - 1) * recordPageSize
    const result = await transaction(db, async connection => {
      const [groups] = await connection.query(`
        SELECT MIN(department) AS department, COUNT(*) AS size
          ${match ? ', COUNT(CASE WHEN ' + match + ' THEN 1 END) AS matches' : ''}
        FROM ?? WHERE deletedAt IS NULL
        GROUP BY BINARY department ORDER BY MIN(displayOrder)
      `, [...terms, table])
      const departments = groups.map(group => group.department).filter(Boolean).sort(order.compare)
      const page = { rows: [], total: 0, departments }
      for (const group of groups) {
        if (!department || group.department === department) page.total += group.matches ?? group.size
      }
      if (req.body.includeCounts === true) {
        const other = service ? 'products' : 'service_catalog'
        const [[{ size }]] = await connection.query(
          'SELECT COUNT(*) AS size FROM ?? WHERE deletedAt IS NULL', [other])
        page[label + 's'] = groups.reduce((sum, group) => sum + group.size, 0)
        page[service ? 'products' : 'services'] = size
      }
      if (offset >= page.total) return page

      // Limit the covering index scan before loading descriptions and version
      // fields. The original catalog order breaks ties in both sort directions.
      const sort = catalogOrder ? '' :
        'NATURAL_SORT_KEY(name) COLLATE uca1400_ai_ci ' + (descending ? 'DESC' : 'ASC') + ', '
      const [ids] = await connection.query(`
        SELECT id FROM ?? WHERE deletedAt IS NULL
          ${department ? 'AND BINARY department = BINARY ?' : ''}
          ${match ? 'AND ' + match : ''}
        ORDER BY ${sort}displayOrder, name, id LIMIT ? OFFSET ?
      `, [table, ...(department ? [department] : []), ...terms, recordPageSize, offset])
      if (!ids.length) return page
      const keys = ids.map(row => row.id)
      const [rows] = await connection.query(`
        SELECT id, name, description, displayOrder, active, createdAt, updatedAt, classificationCode, classificationType, department, productGroup${service ? '' : ', brand'}
        FROM ?? WHERE deletedAt IS NULL AND id IN (?) ORDER BY FIELD(id, ?)
      `, [table, keys, keys])
      rows.forEach(setCatalogVersion)
      page.rows = rows
      return page
    })
    res.json(result)
  })

  app.post(path + '/import', async (req, res) => {
    try {
      res.json(await importProducts(db, req.body, { read, check }, service))
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err
      res.status(409).json({ error: 'Duplicate ' + label + ' in this department. Review the file.' })
    }
  })

  // Lock before checking the version so concurrent edits cannot overwrite each other.
  async function update(req, values) {
    const id = Number(req.params.id)
    check(unsigned(id) && id > 0, 'Invalid record.')
    return transaction(db, async connection => {
      const [[row]] = await connection.query(
        'SELECT * FROM ?? WHERE id = ? AND deletedAt IS NULL FOR UPDATE', [table, id],
      )
      check(row, 'Record not found.', 404)
      checkVersion(req, catalogVersion(row))
      await connection.query('UPDATE ?? SET ? WHERE id = ?', [table, values, id])
      return id
    })
  }

  async function save(req, res) {
    const data = req.body
    const name = read(data, 'name')
    const editing = Boolean(req.params.id)
    const values = { name }
    if (!service && data.brand !== undefined) values.brand = read(data, 'brand', 255)
    if (!editing || data.displayOrder !== undefined) {
      check(unsigned(data.displayOrder), 'Enter a whole display order of zero or more.')
      values.displayOrder = data.displayOrder
    }
    if (!editing || data.active !== undefined) {
      check(typeof data.active === 'boolean', 'Select Active or Inactive.')
      values.active = data.active
    }
    if (!editing || data.description !== undefined) {
      values.description = read(data, 'description', 4000)
    }
    // Older clients round-trip classification fields on unassigned products.
    if (service || (data.department !== undefined && (!editing || data.department || data.editClassification === true))) {
      Object.assign(values, productFields(data, { read, check }, service, true), { classificationUpdatedAt: new Date() })
    } else if (data.hsnCode !== undefined) {
      check(typeof data.hsnCode === 'string', 'Enter an HSN code of 4, 6 or 8 digits.')
      const code = read(data, 'hsnCode', 8)
      check(!code || /^(?:\d{4}|\d{6}|\d{8})$/.test(code), 'Enter an HSN code of 4, 6 or 8 digits.')
      if (code || editing) {
        values.classificationCode = code || null
        values.classificationType = code ? 'HSN' : null
        values.classificationUpdatedAt = new Date()
      }
    }
    try {
      if (editing) return res.json({ id: await update(req, values) })
      const [result] = await db.query('INSERT INTO ?? SET ?', [table, values])
      res.status(201).json({ id: result.insertId })
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error
      if (!editing) {
        // Reuse a soft-deleted product's ID to preserve its ticket history.
        if (!service && data.hsnCode === '') {
          values.classificationCode = null
          values.classificationType = null
          values.classificationUpdatedAt = new Date()
        }
        const [result] = await db.query(
          `UPDATE ?? SET id = LAST_INSERT_ID(id), ?, deletedAt = NULL
           WHERE deletedAt IS NOT NULL AND name = ? AND department = ?`,
          [table, values, name, values.department ?? ''],
        )
        if (result.affectedRows) return res.status(201).json({ id: result.insertId })
      }
      res.status(409).json({ error: 'This ' + label + ' already exists in this department.' })
    }
  }
  app.post(path, save)
  app.put(path + '/:id', save)
  app.delete(path + '/:id', async (req, res) => {
    await update(req, { deletedAt: new Date() })
    res.sendStatus(204)
  })
}
