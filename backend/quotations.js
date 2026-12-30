import { queuedReads } from './queuedReads.js'
import { publicQuote, registerResponses, retainVersions } from './quotationResponse.js'
import { onCallRequest } from '../shared/recordOptions.mjs'
import { transaction } from './recordVersions.js'
import {
  hasEarlierRecords, resolveQuotationLink, sameCustomer, saveQuotationLink, ticketDay, unmodified,
} from './quotationLinks.js'
import { priceRevision, reverseAmounts } from '../shared/quotationPricing.mjs'
import { quoteTotals } from '../frontend/src/quotation.js'
import { parsePrice } from '../frontend/src/reportAmounts.js'
import { decode, validateInk } from './signing/validation.js'
import { renderQuotation } from './quotationPdf.js'
import { registerQuotationEmail } from './quotationEmail.js'

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const earlierId = /^legacy-([1-9]\d{0,9})$/
const pageSize = 10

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
  function price(value) {
    const paise = parsePrice(value)
    check(paise !== null, 'Enter a non-negative price with up to two decimal places.')
    return paise
  }
  q.items = input.items.map(item => {
    check(item && (preview || (typeof item.id === 'string' && uuid.test(item.id) && !ids.has(item.id))), 'Invalid product ID.')
    ids.add(item.id)
    const { id, quantity, sgst, cgst, igst = 0 } = item
    check(igst === 0 || (igst === 18 && sgst === 0 && cgst === 0), 'IGST cannot be combined with SGST or CGST.')
    const name = read(item, 'name')
    const brand = read(item, 'brand')
    const product = {
      id, name, ...(brand && { brand }), description: read(item, 'description', 1000),
      quantity, sgst, cgst, ...(igst && { igst }),
    }
    check(name && typeof quantity === 'string' && Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0,
      'Check the product name and quantity.')
    check([sgst, cgst].every(rate => [0, 9, 18].includes(rate)) && sgst + cgst <= 18, 'Check the tax rates.')
    if (item.inclusiveAmount !== undefined) {
      const gross = price(item.inclusiveAmount)
      check(!item.inclusive, 'Check the tax-inclusive amount.')
      const line = reverseAmounts(gross, Number(quantity), igst || sgst, cgst)
      return { ...product, price: line.price, inclusiveAmount: item.inclusiveAmount }
    }
    price(item.price)
    return { ...product, price: item.price, ...(item.inclusive === true && { inclusive: true }) }
  })
  q.discount = input.discount ?? ''
  if (q.discount !== '') price(q.discount)
  return q
}

const current = 'SELECT id, updatedAt AS saved, details, revision, 0 AS legacy, searchText FROM quotation_records WHERE revision > 0'

// Revision zero in storage marks a deletion. An edit or deletion of an earlier
// record shadows the original, which stays intact in the old table.
const legacy = "SELECT CONCAT('legacy-',id) AS id, createdAt AS saved, " +
  "JSON_OBJECT('id', CONCAT('legacy-',id), 'number', CONCAT('#', id), 'name', name, 'date', DATE(createdAt), 'valid', validUntil, " +
  "'email',email,'mobile',mobile,'address',address,'subject',subject,'reference',reference," +
  "'items', JSON_EXTRACT(products, '$'), 'totalPaise',totalPaise) AS details, 0 AS revision, 1 AS legacy " +
  ", CONCAT_WS(' ', CONCAT('#', id), name, mobile, email, subject, reference, productSearch) AS searchText " +
  "FROM quotations WHERE " + unmodified

export function registerQuotations(app, db, validation) {
  const { check, read } = validation
  registerResponses(app, db, validation)
  app.post('/api/quotations/tickets', async (req, res) => {
    const term = read(req.body, 'term', 100)
    if (!term) return res.json([])
    const [rows] = await db.execute(
      `SELECT id, customer, name, contact, mobile, email, address, gst, requestType, i.ticketKey,
              ${ticketDay} AS ticketDate
       FROM tickets t LEFT JOIN ticket_identities i ON i.ticketId=t.id
       WHERE archivedAt IS NULL AND LOCATE(?, id) > 0
       ORDER BY id = ? DESC, date DESC, id DESC LIMIT 12`,
      [term, term],
    )
    res.json(rows)
  })

  // Resolve the rounding policy and any original adjustment from storage.
  // A browser may preview an unsaved draft but cannot set its final total.
  async function savedPricing(connection, id, revision) {
    if (revision !== 0) {
      const [[row]] = await connection.execute(
        'SELECT details, revision FROM quotation_records WHERE id=? AND revision>0', [id],
      )
      if (revision !== undefined) {
        check(row && Number(row.revision) === revision, 'Quotation changed. Reopen it from history before saving again.', 409)
      }
      if (row) return decode(row.details)
    }
    const match = earlierId.exec(id)
    if (!match) return null
    if (!await hasEarlierRecords(connection)) {
      check(revision !== 0, 'Invalid earlier quotation.')
      return null
    }
    const [[row]] = await connection.execute('SELECT products, totalPaise FROM quotations WHERE id=?', [match[1]])
    check(row || revision !== 0, 'Quotation not found.', 404)
    return row && { items: decode(row.products), totalPaise: row.totalPaise }
  }

  async function pdf(input, print = false, saved) {
    const draft = quotation(input, validation, true)
    const currentQuote = saved ?? await savedPricing(db, draft.id)
    const original = currentQuote?.earlierVersions?.find(entry => entry.number === draft.number)
    const q = priceRevision(draft, original ?? currentQuote)
    if (input.ticketId && validDay(input.ticketDate)) {
      // Saved quotations retain the date shown when linked, even if the ticket is later removed.
      q.ticketId = read(input, 'ticketId', 100)
      q.ticketDate = input.ticketDate
    } else if (input.ticketId === undefined && q.reference && q.reference.length <= 100) {
      const [[ticket]] = await db.execute(
        `SELECT CASE WHEN l.quoteId IS NOT NULL THEN l.ticketDate
                     ELSE DATE(t.date + INTERVAL 330 MINUTE) END AS day
           FROM (SELECT ? AS number) ref
           LEFT JOIN quotation_ticket_links l ON l.quoteId=? AND BINARY l.issuedId=BINARY ref.number
           LEFT JOIN tickets t ON t.id=ref.number AND BINARY t.name=BINARY ?`,
        [q.reference, q.id, q.name],
      )
      q.ticketDate = ticket?.day
    }
    return renderQuotation(q, print)
  }
  // Email already loaded the exact signed revision.
  registerQuotationEmail(app, db, validation, saved => pdf(saved, false, saved))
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
        `UPDATE quotation_records SET revision=0, quoteNumber=UUID() WHERE id=? AND revision=?
           AND JSON_EXTRACT(details,'$.earlierVersions') IS NULL
           AND COALESCE(JSON_VALUE(details,'$.response'),'') <> 'Accepted'`, [id, revision],
      )
      check(result.affectedRows, 'Quotation changed. Refresh history before deleting.', 409)
    }
    res.sendStatus(204)
  })

  app.post('/api/quotations', async (req, res) => {
    const draft = quotation(req.body?.quote, validation)
    const revision = req.body.revision
    check(Number.isSafeInteger(revision) && revision >= 0, 'Invalid quotation revision.')
    await transaction(db, async connection => {
      const q = priceRevision(draft, await savedPricing(connection, draft.id, revision))
      const totals = quoteTotals(q)
      check(!totals.error, totals.error)
      const link = await resolveQuotationLink(connection, q, req.body.quote,
        revision > 0 || earlierId.test(q.id), validation)
      await retainVersions(connection, q, revision, link, req.body.revise === true, check)
      const search = [q.number, q.name, q.contact, q.email, q.mobile, q.subject, q.reference, q.ticketId,
        ...q.items.flatMap(item => item.brand ? [item.brand, item.name] : [item.name])].join(' ')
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
      await saveQuotationLink(connection, q, link)
    })
    res.status(revision ? 200 : 201).json({ revision: revision + 1 })
  })

  const readHistory = queuedReads()
  app.post('/api/quotations/history', async (req, res) => {
    const ticketId = read(req.body, 'ticketId', 100)
    const term = read(req.body, 'term', 255)
    const page = req.body?.page ?? 1
    check(Number.isSafeInteger(page) && page > 0 && page <= 100000000, 'Invalid page.')
    const order = req.body?.oldest === true ? 'ASC' : 'DESC'
    const includeCounts = req.body?.includeCounts !== false
    res.json(await readHistory([ticketId, term, page, order, includeCounts],
      () => historyPage(ticketId, term, page, order, includeCounts)))
  })

  async function historyPage(ticketId, term, page, order, includeCounts) {
    const includeEarlier = await hasEarlierRecords(db)
    const sql = includeEarlier ? current + ' UNION ALL ' + legacy : current
    // Read the current ticket number from the permanent association, independently
    // of the number printed in the original document or present in its search text.
    const filter = ticketId ? 't.id=?' : '(INSTR(q.searchText,?)>0 OR INSTR(t.id,?)>0)'
    // For the unfiltered current register, page the ordered keys before
    // joining large JSON documents. The scalar count uses the same snapshot.
    const simple = !includeEarlier && !ticketId && !term
    const links = `LEFT JOIN quotation_ticket_links l ON l.quoteId=q.id
       LEFT JOIN ticket_identities i ON i.ticketKey=l.ticketKey
       LEFT JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}`
    const [rows] = simple ? await db.query(
      `SELECT q.details, q.revision, 0 AS legacy, t.id AS linkedId, t.requestType, i.ticketKey, l.ticketDate,
              (SELECT COUNT(*) FROM quotation_records WHERE revision > 0) AS total
       FROM (SELECT id, updatedAt FROM quotation_records WHERE revision > 0
             ORDER BY updatedAt ${order}, id ${order} LIMIT ? OFFSET ?) p
       JOIN quotation_records q ON q.id=p.id ${links}
       ORDER BY p.updatedAt ${order}, p.id ${order}`,
      [pageSize, (page - 1) * pageSize],
    ) : await db.query(
      `SELECT q.details, q.revision, q.legacy, t.id AS linkedId, t.requestType, i.ticketKey, l.ticketDate,
              COUNT(*) OVER () AS total
       FROM (${sql}) q ${links}
       WHERE ${filter} ORDER BY q.saved ${order}, q.id ${order} LIMIT ? OFFSET ?`,
      [...(ticketId ? [ticketId] : [term, term]), pageSize, (page - 1) * pageSize],
    )
    const counts = includeCounts ? await summaryCounts(includeEarlier) : undefined
    return {
      total: rows[0]?.total ?? 0, pageSize, counts,
      rows: rows.map(row => ({
        legacy: Number(row.legacy) === 1, revision: Number(row.revision),
        link: row.linkedId ? { id: row.linkedId, ticketKey: row.ticketKey, ticketDate: row.ticketDate } : null,
        ...(row.requestType === onCallRequest && { onCall: true }),
        quote: publicQuote(decode(row.details)),
      })),
    }
  }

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
