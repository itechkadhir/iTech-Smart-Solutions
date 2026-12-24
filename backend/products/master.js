import { catalogVersion, transaction } from '../recordVersions.js'

// Create General inside the transaction so failed products leave no empty category.
async function generalCategory(connection) {
  const [result] = await connection.query(
    `INSERT INTO product_categories (name, categoryType, description, displayOrder, active)
     VALUES ('General', 'Hardware', '', 0, 1)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
  )
  return result.insertId
}

const unsigned = (value) => Number.isInteger(value) && value >= 0 && value <= 4294967295

async function lockRecord(connection, table, id) {
  const [[row]] = await connection.query(
    'SELECT * FROM ?? WHERE id = ? AND deletedAt IS NULL FOR UPDATE', [table, id],
  )
  return row
}

export function registerCatalog(app, db, { check, read, checkVersion }) {
  function requireCurrent(req, row) {
    check(row, 'Record not found.', 404)
    checkVersion(req, catalogVersion(row), 'Record changed. Refresh the page and reopen it.')
  }

  app.get('/api/products', async (req, res) => {
    const master = req.query.view === 'master'
    const type = master ? undefined : req.query.type
    const filter = type === 'Software' || type === 'Hardware' ? 'AND c.categoryType = ?' : ''
    const params = filter ? [type] : []
    const [categories] = await db.query(`
      SELECT ${master ? 'id, name, categoryType, description, displayOrder, active, createdAt, updatedAt' : 'id, name'}
      FROM product_categories c WHERE deletedAt IS NULL ${master ? '' : 'AND active = 1'}
        ${filter}
      ORDER BY displayOrder, name
    `, params)
    const [products] = await db.query(`
      SELECT p.id, p.name, p.categoryId
        ${master ? ', p.description, p.displayOrder, p.active, p.createdAt, p.updatedAt, p.classificationCode, p.classificationType' : ''}
      FROM product_types p JOIN product_categories c ON c.id = p.categoryId
      WHERE p.deletedAt IS NULL AND c.deletedAt IS NULL
        ${master ? '' : 'AND p.active = 1 AND c.active = 1'}
        ${filter}
      ORDER BY c.displayOrder, c.name, p.displayOrder, p.name
    `, params)
    if (master) {
      for (const row of categories) row.editVersion = catalogVersion(row)
      for (const row of products) row.editVersion = catalogVersion(row)
    }
    res.json({ categories, products })
  })

  for (const [resource, table] of [
    ['categories', 'product_categories'],
    ['types', 'product_types'],
  ]) {
    const path = '/api/products/' + resource
    const isProduct = resource === 'types'
    async function save(req, res) {
      const data = req.body
      const name = read(data, 'name')
      check(name, 'Enter a name.')
      const editing = Boolean(req.params.id)
      const useGeneral = isProduct && !editing && data.useGeneral === true && data.categoryId === undefined
      const values = { name }
      if (!editing) {
        if (data.categoryType !== undefined) {
          check(['Software', 'Hardware'].includes(data.categoryType), 'Select Software or Hardware.')
        }
        if (!isProduct) values.categoryType = data.categoryType ?? 'Hardware'
      }
      // Edit forms omit these fields. Keep existing values unless a caller supplies them.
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
      if (isProduct) {
        if (!useGeneral) {
          check(unsigned(data.categoryId) && data.categoryId > 0, 'Check the product details and try again.')
          values.categoryId = data.categoryId
        }
        if (data.hsnCode !== undefined) {
          check(typeof data.hsnCode === 'string', 'Enter an HSN code of 4, 6 or 8 digits.')
          const hsnCode = read(data, 'hsnCode', 8)
          if (hsnCode) {
            check(/^(?:\d{4}|\d{6}|\d{8})$/.test(hsnCode), 'Enter an HSN code of 4, 6 or 8 digits.')
          }
          if (hsnCode || editing) {
            values.classificationCode = hsnCode || null
            values.classificationType = hsnCode ? 'HSN' : null
            values.classificationUpdatedAt = new Date()
          }
        }
      }

      async function write(connection) {
        if (isProduct) {
          // Serialize category deletion with creation and moves into that category.
          const categoryId = useGeneral ? await generalCategory(connection) : data.categoryId
          const category = await lockRecord(connection, 'product_categories', categoryId)
          if (useGeneral) {
            check(category?.active && category.categoryType === 'Hardware', 'New products cannot be added right now.', 409)
            values.categoryId = category.id
          }
          check(category, 'Refresh Product Master and try again.')
          if (!editing && data.categoryType !== undefined) {
            check(category.categoryType === data.categoryType, 'The product does not match the selected type.')
          }
        }
        if (editing) {
          const id = Number(req.params.id)
          check(unsigned(id) && id > 0, 'Invalid record.')
          requireCurrent(req, await lockRecord(connection, table, id))
          const [result] = await connection.query(
            'UPDATE ?? SET ? WHERE id = ? AND deletedAt IS NULL', [table, values, id],
          )
          check(result.affectedRows, 'Record not found.', 404)
          return id
        }
        try {
          const [result] = await connection.query('INSERT INTO ?? SET ?', [table, values])
          return result.insertId
        } catch (error) {
          if (error.code !== 'ER_DUP_ENTRY') throw error
          // Restore only the deleted row in this name scope. LAST_INSERT_ID
          // returns its original key on the same connection without a second read.
          const scope = isProduct ? ' AND categoryId = ?' : ''
          const restored = { ...values, deletedAt: null }
          if (isProduct && data.hsnCode === '') {
            restored.classificationType = null
            restored.classificationCode = null
            restored.classificationUpdatedAt = new Date()
          }
          const [result] = await connection.query(
            'UPDATE ?? SET id = LAST_INSERT_ID(id), ? WHERE deletedAt IS NOT NULL AND name = ?' + scope,
            [table, restored, name, ...(isProduct ? [values.categoryId] : [])],
          )
          if (!result.affectedRows) throw error
          return result.insertId
        }
      }

      try {
        const id = isProduct || editing ? await transaction(db, write) : await write(db)
        res.status(editing ? 200 : 201).json({ id })
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error
        res.status(409).json({
          error: isProduct
            ? 'This product already exists.'
            : 'This name already exists.',
        })
      }
    }
    app.post(path, save)
    app.put(path + '/:id', save)
    app.delete(path + '/:id', async (req, res) => {
      const id = Number(req.params.id)
      check(unsigned(id) && id > 0, 'Invalid record.')

      await transaction(db, async connection => {
        requireCurrent(req, await lockRecord(connection, table, id))
        if (!isProduct) {
          const [products] = await connection.execute(
            'SELECT id FROM product_types WHERE categoryId = ? AND deletedAt IS NULL LIMIT 1',
            [id],
          )
          check(!products.length, 'This entry is still linked to products.', 409)
        }
        const [result] = await connection.query(
          'UPDATE ?? SET deletedAt = CURRENT_TIMESTAMP(6) WHERE id = ? AND deletedAt IS NULL',
          [table, id],
        )
        check(result.affectedRows, 'Record not found.', 404)
      })
      res.sendStatus(204)
    })
  }
}
