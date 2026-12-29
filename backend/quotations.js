import { transaction } from './recordVersions.js'
import { reverseAmounts } from '../shared/quotationPricing.mjs'
import { validateInk } from './signing/validation.js'
import { renderQuotation } from './quotationPdf.js'
import { registerQuotationEmail } from './quotationEmail.js'

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const earlierId = /^legacy-([1-9]\d{0,9})$/
const pageSize = 10
const ticketDay = "DATE_FORMAT(date + INTERVAL 330 MINUTE, '%Y-%m-%d')"

function validDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

function quotation(input, { check, read }, preview = false) {
  check(typeof input?.id === 'string' && (uuid.test(input.id) || earlierId.test(input.id)), 'Invalid quotation ID.')
  check(validDay(input.date) && ((preview && !input.valid) || (validDay(input.valid) && input.valid >= input.date)), 'Check quotation dates.')
  const q = { id: input.id, date: input.date, valid: input.valid, number: read(input, 'number', 80) }
  for (const key of ['name', 'contact', 'mobile', 'email', 'gst', 'address', 'subject', 'reference',
    'terms', 'payment', 'notes', 'signer', 'designation']) {
    q[key] = read(input, key, 65535)
  }
  check(q.number && q.name, 'Enter a quotation number and customer name.')
  if (input.signature) {
    check(q.signer, 'Enter the authorized signatory name.')
    try {
      q.signature = { strokes: validateInk(input.signature.strokes), sealed: input.signature.sealed === true }
    } catch (error) {
      check(false, error.safe ? error.message : 'Invalid signature.')
    }
  }
  check(Array.isArray(input.items) && input.items.length, 'Add at least one product.')
  const ids = new Set()
  let subtotal = 0
  function price(value) {
    check(typeof value === 'string' && value.length <= 32 && /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value),
      'Enter a non-negative price with up to two decimal places.')
    return Math.round(Number(value) * 100)
  }
  q.items = input.items.map(item => {
    check(item && (preview || (typeof item.id === 'string' && uuid.test(item.id) && !ids.has(item.id))), 'Invalid product ID.')
    ids.add(item.id)
    const { id, quantity, sgst, cgst, igst = 0 } = item
    check(igst === 0 || (igst === 18 && sgst === 0 && cgst === 0), 'IGST cannot be combined with SGST or CGST.')
    const integrated = igst ? { igst } : {}
    const name = read(item, 'name')
    check(name && typeof quantity === 'string' && Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0,
      'Check the product name and quantity.')
    check([sgst, cgst].every(rate => [0, 9, 18].includes(rate)) && sgst + cgst <= 18, 'Check the tax rates.')
    if (item.inclusiveAmount !== undefined) {
      const gross = price(item.inclusiveAmount)
      check(Number.isSafeInteger(gross * 118) && !item.inclusive, 'Check the tax-inclusive amount.')
      const line = reverseAmounts(gross, Number(quantity), igst || sgst, cgst)
      subtotal += line.amount
      return { id, name, quantity, price: line.price, sgst, cgst, ...integrated, inclusiveAmount: item.inclusiveAmount,
        description: read(item, 'description', 1000) }
    }
    subtotal += price(item.price) * Number(quantity)
    return { ...(item.inclusive === true && { inclusive: true }), ...integrated, id, name, quantity, price: item.price, sgst, cgst, description: read(item, 'description', 1000) }
  })
  q.discount = input.discount ?? ''
  check(Number.isSafeInteger(subtotal * 118) && price(q.discount === '' ? '0' : q.discount) <= subtotal,
    'Check the quotation subtotal and discount.')
  return q
}

const current = 'SELECT id, updatedAt AS saved, details, revision, 0 AS legacy FROM quotation_records WHERE revision > 0 AND INSTR(searchText, ?) > 0'

// Revision zero in storage marks a deletion. An edit or deletion of an earlier
// record shadows the original, which stays intact in the old table.
const unmodified = "NOT EXISTS (SELECT 1 FROM quotation_records r WHERE r.id=CONCAT('legacy-',quotations.id))"
const legacy = "SELECT CONCAT('legacy-',id) AS id, createdAt AS saved, " +
  "JSON_OBJECT('id', CONCAT('legacy-',id), 'number', CONCAT('#', id), 'name', name, 'date', DATE(createdAt), 'valid', validUntil, " +
  "'email',email,'mobile',mobile,'address',address,'subject',subject,'reference',reference," +
  "'items', JSON_EXTRACT(products, '$'), 'totalPaise',totalPaise) AS details, 0 AS revision, 1 AS legacy " +
  "FROM quotations WHERE " + unmodified + " AND INSTR(CONCAT_WS(' ', CONCAT('#', id), name, mobile, email, subject, reference, productSearch), ?) > 0"

const linkedQuotation = `((JSON_UNQUOTE(JSON_EXTRACT(q.details,'$.ticketId'))=t.id
          AND JSON_UNQUOTE(JSON_EXTRACT(q.details,'$.ticketCustomer'))=t.customer)
        OR (JSON_EXTRACT(q.details,'$.ticketId') IS NULL
          AND JSON_UNQUOTE(JSON_EXTRACT(q.details,'$.reference'))=t.id
          AND JSON_UNQUOTE(JSON_EXTRACT(q.details,'$.name'))=t.name))`

export async function hasEarlierRecords(db) {
  const [tables] = await db.query(
    "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='quotations' AND TABLE_COMMENT='itech.quotations.v1'",
  )
  return tables.length > 0
}

// Use the same explicit links and legacy matches as View Tickets, without returning document contents.
export async function linkedQuotationKeys(db, ids, earlier) {
  const [rows] = await db.query(
    `SELECT q.id, q.revision FROM quotation_records q JOIN tickets t ON ${linkedQuotation}
       WHERE q.revision>0 AND t.id IN (?) ORDER BY q.id`, [ids],
  )
  if (earlier) {
    const [old] = await db.query(
      `SELECT CONCAT('legacy-',quotations.id) AS id, 0 AS revision FROM quotations
        JOIN tickets t ON quotations.reference=t.id AND quotations.name=t.name
        WHERE t.id IN (?) AND ${unmodified} ORDER BY quotations.id`, [ids],
    )
    rows.push(...old)
  }
  return rows
}

export function registerQuotations(app, db, validation) {
  const { check, read } = validation
  app.post('/api/quotations/tickets', async (req, res) => {
    const term = read(req.body, 'term', 100)
    if (!term) return res.json([])
    const [rows] = await db.execute(
      `SELECT id, customer, name, contact, mobile, email, address, gst, requestType,
              ${ticketDay} AS ticketDate
       FROM tickets WHERE archivedAt IS NULL AND LOCATE(?, id) > 0
       ORDER BY id = ? DESC, date DESC, id DESC LIMIT 12`,
      [term, term],
    )
    res.json(rows)
  })

  async function applyLink(connection, q, input) {
    if (input.ticketId === undefined) {
      // Older clients link by reference and name only.
      if (q.reference && q.reference.length <= 100) {
        const [[match]] = await connection.execute(
          'SELECT archivedAt FROM tickets WHERE id=? AND name=? FOR UPDATE', [q.reference, q.name],
        )
        check(!match?.archivedAt, 'The ticket was archived. Unlink it or restore it first.', 409)
      }
      return
    }
    q.ticketId = read(input, 'ticketId', 100)
    if (!q.ticketId) return
    const [[ticket]] = await connection.execute(
      `SELECT id, customer, ${ticketDay} AS day FROM tickets WHERE id=? AND archivedAt IS NULL FOR UPDATE`, [q.ticketId],
    )
    check(ticket && ticket.customer === input.ticketCustomer,
      'The ticket or its customer changed. Unlink or select the ticket again.', 409)
    q.ticketId = ticket.id
    q.ticketCustomer = ticket.customer
    q.ticketDate = ticket.day
  }
  async function pdf(input, print = false) {
    const q = quotation(input, validation, true)
    if (earlierId.test(q.id) && input.totalPaise != null) {
      check(Number.isSafeInteger(Number(input.totalPaise)), 'Check the original total.')
      q.totalPaise = Number(input.totalPaise)
    }
    if (input.ticketId && validDay(input.ticketDate)) {
      // Saved quotations retain the date shown when linked, even if the ticket is later removed.
      q.ticketId = read(input, 'ticketId', 100)
      q.ticketDate = input.ticketDate
    } else if (input.ticketId === undefined && q.reference && q.reference.length <= 100) {
      const [[ticket]] = await db.execute(
        "SELECT DATE_FORMAT(date + INTERVAL 330 MINUTE, '%Y-%m-%d') AS day FROM tickets WHERE id=?",
        [q.reference],
      )
      q.ticketDate = ticket?.day
    }
    return renderQuotation(q, print)
  }
  registerQuotationEmail(app, db, validation, pdf)
  app.post('/api/quotations/pdf', async (req, res) => {
    const bytes = await pdf(req.body?.quote, req.body.print === true)
    res.type('application/pdf').send(bytes)
  })

  async function verifyEarlier(id) {
    const match = earlierId.exec(id)
    check(match && await hasEarlierRecords(db), 'Invalid earlier quotation.')
    const [rows] = await db.execute('SELECT id FROM quotations WHERE id=?', [match[1]])
    check(rows.length, 'Quotation not found.', 404)
  }

  app.delete('/api/quotations/:id', async (req, res) => {
    const { id } = req.params
    const revision = req.body?.revision
    check(uuid.test(id) || earlierId.test(id), 'Invalid quotation ID.')
    check(Number.isSafeInteger(revision) && revision >= 0, 'Invalid quotation revision.')
    if (revision === 0) {
      await verifyEarlier(id)
      await db.execute(
        "INSERT INTO quotation_records (id, quoteNumber, details, searchText, revision) VALUES (?, UUID(), '{}', '', 0)", [id],
      )
    } else {
      const [result] = await db.execute(
        'UPDATE quotation_records SET revision=0, quoteNumber=UUID() WHERE id=? AND revision=?', [id, revision],
      )
      check(result.affectedRows, 'Quotation changed. Refresh history before deleting.', 409)
    }
    res.sendStatus(204)
  })

  app.post('/api/quotations', async (req, res) => {
    const q = quotation(req.body?.quote, validation)
    const revision = req.body.revision
    check(Number.isSafeInteger(revision) && revision >= 0, 'Invalid quotation revision.')
    if (revision === 0 && earlierId.test(q.id)) await verifyEarlier(q.id)
    await transaction(db, async connection => {
      // Serialize the link and its insert with ticket deletion, even without a foreign key.
      await applyLink(connection, q, req.body.quote)
      const search = [q.number, q.name, q.contact, q.email, q.mobile, q.subject, q.reference, q.ticketId,
        ...q.items.map(item => item.name)].join(' ')
      const values = [q.number, JSON.stringify(q), search, q.id]
      if (revision === 0) {
        await connection.execute('INSERT INTO quotation_records (quoteNumber, details, searchText, id) VALUES (?, ?, ?, ?)', values)
      } else {
        const [result] = await connection.execute(
          'UPDATE quotation_records SET quoteNumber=?, details=?, searchText=?, revision=revision+1 WHERE id=? AND revision=?',
          [...values, revision],
        )
        check(result.affectedRows, 'Quotation changed. Reopen it from history before saving again.', 409)
      }
    })
    res.status(revision ? 200 : 201).json({ revision: revision + 1 })
  })

  app.post('/api/quotations/history', async (req, res) => {
    const ticketId = read(req.body, 'ticketId', 100)
    const term = ticketId || read(req.body, 'term', 255)
    const page = req.body?.page ?? 1
    check(Number.isSafeInteger(page) && page > 0 && page <= 100000000, 'Invalid page.')
    const includeEarlier = await hasEarlierRecords(db)
    const sql = includeEarlier ? current + ' UNION ALL ' + legacy : current
    const order = req.body?.oldest === true ? 'ASC' : 'DESC'
    const params = includeEarlier ? [term, term] : [term]
    // Older quotations used the reference alone. Require an exact customer match as well.
    let filter = ''
    if (ticketId) {
      filter = `JOIN tickets t ON t.id=? AND ${linkedQuotation}`
      params.push(ticketId)
    }
    const [rows] = await db.query(
      'SELECT q.*, COUNT(*) OVER () AS total FROM (' + sql + ') q ' + filter + ' ORDER BY q.saved ' + order + ', q.id ' + order + ' LIMIT ? OFFSET ?',
      [...params, pageSize, (page - 1) * pageSize],
    )
    const counts = req.body?.includeCounts === false ? undefined : await summaryCounts(includeEarlier)
    res.json({
      total: rows[0]?.total ?? 0, pageSize, counts,
      rows: rows.map(row => ({
        legacy: Number(row.legacy) === 1, revision: Number(row.revision),
        quote: typeof row.details === 'string' ? JSON.parse(row.details) : row.details,
      })),
    })
  })

  async function summaryCounts(includeEarlier) {
    const dates = "SELECT JSON_UNQUOTE(JSON_EXTRACT(details, '$.valid')) AS expiry FROM quotation_records WHERE revision > 0" +
      (includeEarlier ? ' UNION ALL SELECT validUntil FROM quotations WHERE ' + unmodified : '')
    const [[counts]] = await db.query(
      'SELECT COUNT(*) AS total, COUNT(CASE WHEN expiry < CURDATE() THEN 1 END) AS expired, ' +
      'COUNT(CASE WHEN expiry >= CURDATE() THEN 1 END) AS valid FROM (' + dates + ') dates',
    )
    return counts
  }
}
