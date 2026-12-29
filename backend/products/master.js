import { recordPageSize } from '../../shared/recordOptions.mjs'
import { importProducts, productFields } from './import.js'
import { catalogVersion, checkVersion, transaction } from '../recordVersions.js'

const unsigned = value => Number.isInteger(value) && value >= 0 && value <= 4294967295

export function registerCatalog(app, db, { check, read }) {
  app.get('/api/products', async (req, res) => {
    const master = req.query.view === 'master'
    const [products] = await db.query(`
      SELECT id, name
        ${master ? ', description, displayOrder, active, createdAt, updatedAt, classificationCode, classificationType, department, productGroup' : ', department'}
      FROM products WHERE deletedAt IS NULL
        ${master ? '' : 'AND active = 1'}
      ORDER BY displayOrder, name, id
    `)
    if (master) {
      for (const row of products) row.editVersion = catalogVersion(row)
    } else {
      const names = new Set()
      const repeated = new Set()
      for (const row of products) {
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
  // Keep the same natural name order as the editor, including numeric model names.
  const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  app.post(path + '/search', async (req, res) => {
    const { term, descending, batch, department = '', catalogOrder = false } = req.body ?? {}
    check(typeof department === 'string' && typeof catalogOrder === 'boolean', 'Invalid product filter.')
    check(typeof term === 'string' && typeof descending === 'boolean' && unsigned(batch) && batch > 0,
      'Invalid product search.')
    const [index] = await db.query(`
      SELECT id, name, department, classificationCode FROM ??
      WHERE deletedAt IS NULL ORDER BY displayOrder, name, id
    `, [table])
    const counts = {}
    if (req.body.includeCounts === true) {
      const [[{ other }]] = await db.query('SELECT COUNT(*) AS other FROM ?? WHERE deletedAt IS NULL',
        [service ? 'products' : 'service_catalog'])
      counts.products = service ? other : index.length
      counts.services = service ? index.length : other
    }
    const departments = [...new Set(index.map(item => item.department).filter(Boolean))].sort(order.compare)
    const matches = index.filter(item => (!department || item.department === department) &&
      (item.name.toLowerCase().includes(term) || item.classificationCode?.includes(term)),
    )
    if (!catalogOrder) matches.sort((a, b) => order.compare(a.name, b.name) * (descending ? -1 : 1))
    const ids = matches.slice((batch - 1) * recordPageSize, batch * recordPageSize).map(item => item.id)
    const result = { total: matches.length, departments, ...counts }
    if (!ids.length) return res.json({ rows: [], ...result })
    const [rows] = await db.query(`
      SELECT id, name, description, displayOrder, active, createdAt, updatedAt, classificationCode, classificationType, department, productGroup
      FROM ?? WHERE deletedAt IS NULL AND id IN (?)
    `, [table, ids])
    rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
    for (const row of rows) row.editVersion = catalogVersion(row)
    res.json({ rows, ...result })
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
    check(name, 'Enter a name.')
    const editing = Boolean(req.params.id)
    const values = { name }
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
    if (service || (data.department !== undefined && !(editing && data.department === ''))) {
      Object.assign(values, productFields(data, { read, check }, service), { classificationUpdatedAt: new Date() })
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
