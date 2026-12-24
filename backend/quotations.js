import { isDeepStrictEqual } from 'node:util'
import { recordPageSize } from '../shared/recordOptions.mjs'
import { maxQuotationLines, quotationAmounts, quotationDay } from '../shared/reports/quotation.mjs'
import { phoneDigits, phoneMatch } from './search.js'
import { transaction } from './recordVersions.js'

// Use the same snapshot for the history action and the locked write, without returning line items in search.
const summary = `id, name, totalPaise, ROUND(UNIX_TIMESTAMP(createdAt) * 1000) AS created,
  SHA2(JSON_ARRAY(requestId, name, mobile, email, address, subject, reference, validUntil, products, totalPaise), 256)
    AS editVersion`
const details = summary + `, mobile, email, address, products, subject, reference,
  DATE_FORMAT(validUntil, '%Y-%m-%d') AS validUntil`

async function findQuotation(db, id, { byRequest = false, lock = false } = {}) {
  const field = byRequest ? 'requestId' : 'id'
  const [[row]] = await db.execute(
    `SELECT ${details} FROM quotations WHERE ${field} = ?${lock ? ' FOR UPDATE' : ''}`, [id],
  )
  if (!row) return null
  if (typeof row.products === 'string') row.products = JSON.parse(row.products)
  return { ...row, created: Number(row.created) }
}

function quotationInput(data, check, read) {
  const name = read(data, 'name')
  check(name, 'Enter a customer name.')
  const mobile = read(data, 'mobile')
  const address = read(data, 'address', 4000)
  const subject = read(data, 'subject')
  const reference = read(data, 'reference')
  const validUntil = read(data, 'validUntil', 10) || null
  if (validUntil) {
    const date = new Date(validUntil + 'T00:00:00Z')
    check(/^[1-9]\d{3}-\d{2}-\d{2}$/.test(validUntil) && Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === validUntil, 'Enter a valid expiry date.')
  }
  const email = read(data, 'email')
  check(!email || /^[^\s@]+@[^\s@]+$/.test(email), 'Check the email address.')
  check(Array.isArray(data.products) && data.products.length && data.products.length <= maxQuotationLines,
    'Check the number of products.')
  const products = data.products.map(line => {
    check(Number.isInteger(line?.productId) && line.productId > 0 && line.productId <= 4294967295,
      'Select a product from Product Master.')
    const { productId, price, quantity, sgst, cgst, inclusive } = line
    return { productId, name: read(line, 'name'), price, quantity, sgst, cgst, inclusive }
  })
  const amounts = quotationAmounts(products)
  check(amounts, 'Check product prices, quantities and tax rates.')
  return {
    name, mobile, email, address, subject, reference, validUntil,
    products, totalPaise: amounts.total,
  }
}

async function validateProducts(connection, products, previous, check) {
  // Keep historical product names when a master item was renamed or disabled.
  // Each original line can exempt only one matching entry from the current catalog.
  const remaining = previous.slice()
  const added = products.filter(line => {
    const index = remaining.findIndex(old => old.productId === line.productId && old.name === line.name)
    if (index < 0) return true
    remaining.splice(index, 1)
    return false
  })
  if (!added.length) return
  const ids = [...new Set(added.map(line => line.productId))]
  const [rows] = await connection.query(
    `SELECT p.id, p.name FROM product_types p
     JOIN product_categories c ON c.id = p.categoryId
     WHERE p.id IN (?) AND p.active = 1 AND c.active = 1
       AND p.deletedAt IS NULL AND c.deletedAt IS NULL LOCK IN SHARE MODE`,
    [ids],
  )
  const catalog = new Map(rows.map(row => [row.id, row.name]))
  check(added.every(line => catalog.get(line.productId) === line.name),
    'Product Master changed. Reopen the quotation form and select current products.', 409)
}

async function insertQuotation(db, quote, check) {
  return transaction(db, async connection => {
    await validateProducts(connection, quote.products, [], check)
    const [result] = await connection.query('INSERT INTO quotations SET ?', {
      ...quote, products: JSON.stringify(quote.products),
    })
    const saved = await findQuotation(connection, result.insertId)
    // Check the actual issue date before commit. Idempotent retries use the original record.
    check(!saved.validUntil || saved.validUntil >= quotationDay(saved.created),
      'Valid until cannot be earlier than the quotation date.')
    return saved
  })
}

export function registerQuotations(app, db, { check, read, checkVersion }) {
  async function load(connection, req, lock = false) {
    const { id } = req.params
    check(/^[1-9]\d{0,9}$/.test(id), 'Invalid quotation number.')
    const quote = await findQuotation(connection, id, { lock })
    check(quote, 'Quotation not found.', 404)
    if (lock) checkVersion(req, quote.editVersion, 'Quotation changed. Refresh and reopen it before trying again.')
    return quote
  }

  function send(res, quote) {
    res.set('X-Record-Version', quote.editVersion).json(quote)
  }

  app.post('/api/quotations/search', async (req, res) => {
    const term = read(req.body, 'term').toLowerCase()
    const before = req.body?.before ?? 4294967296
    check(Number.isInteger(before) && before > 0 && before <= 4294967296, 'Invalid page.')
    const values = term ? [before, term, term, term] : [before]
    const digits = phoneDigits(term)
    const filter = term ? `AND (
      LOCATE(?, CONCAT('q-', LPAD(id, GREATEST(6, CHAR_LENGTH(id)), '0'))) > 0
      OR LOCATE(?, LOWER(name)) > 0
      OR LOCATE(?, productSearch) > 0
      ${digits ? 'OR ' + phoneMatch('mobile', digits, values) : ''}
    )` : ''
    const [rows] = await db.execute(
      `SELECT ${summary} FROM quotations WHERE id < ? ${filter}
       ORDER BY id DESC LIMIT ${recordPageSize + 1}`,
      values,
    )
    const more = rows.length > recordPageSize
    if (more) rows.pop()
    res.json({
      rows: rows.map(row => ({ ...row, created: Number(row.created) })),
      next: more ? rows.at(-1).id : null,
    })
  })

  app.get('/api/quotations/:id', async (req, res) => {
    send(res, await load(db, req))
  })

  app.put('/api/quotations/:id', async (req, res) => {
    const changes = quotationInput(req.body, check, read)
    const updated = await transaction(db, async connection => {
      const original = await load(connection, req, true)
      await validateProducts(connection, changes.products, original.products, check)
      await connection.query('UPDATE quotations SET ? WHERE id = ?', [
        { ...changes, products: JSON.stringify(changes.products) }, original.id,
      ])
      return findQuotation(connection, original.id)
    })
    send(res, updated)
  })

  app.delete('/api/quotations/:id', async (req, res) => {
    await transaction(db, async connection => {
      const original = await load(connection, req, true)
      await connection.execute('DELETE FROM quotations WHERE id = ?', [original.id])
    })
    res.sendStatus(204)
  })

  app.post('/api/quotations', async (req, res) => {
    const requestId = read(req.body, 'requestId', 36)
    check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId), 'Invalid request ID.')
    const quote = { requestId, ...quotationInput(req.body, check, read) }
    try {
      const saved = await insertQuotation(db, quote, check)
      send(res.status(201), saved)
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error
      // A retry after a lost response must never create a second quotation.
      const { requestId, ...input } = quote
      const saved = await findQuotation(db, requestId, { byRequest: true })
      check(saved && Object.entries(input).every(([key, value]) => isDeepStrictEqual(value, saved[key])),
        'This quotation was already saved. Reopen it from quotation history.', 409)
      send(res, saved)
    }
  })
}

