import { queuedReads } from './queuedReads.js'
import { publicQuote, registerResponses, retainVersions } from './quotationResponse.js'
import { onCallRequest, quotationReportType, requestLabel } from '../shared/recordOptions.mjs'
import { transaction } from './recordVersions.js'
import {
  hasEarlierRecords, resolveQuotationLink, sameCustomer, salesAcceptance, saveQuotationLink, ticketDay, unmodified,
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
  check((input.date === '' || validDay(input.date)) && (input.valid === '' || (preview && !input.valid) ||
    (validDay(input.valid) && input.valid >= input.date)), 'Check quotation dates.')
  const q = { id: input.id, date: input.date, valid: input.valid, number: read(input, 'number', 80) }
  for (const key of ['name', 'contact', 'mobile', 'email', 'gst', 'address', 'subject', 'reference',
    'terms', 'payment', 'notes', 'signer', 'designation']) {
    q[key] = read(input, key, 65535)
  }
  if (!q.number) q.number = 'Q-' + q.id.slice(0, 12).toUpperCase()
  if (input.signature) {
    check(q.signer, 'Enter the authorized signatory name.')
    try {
      q.signature = { strokes: validateInk(input.signature.strokes), sealed: input.signature.sealed === true }
    } catch (error) {
      check(false, error.safe ? error.message : 'Invalid signature.')
    }
  }
  check(Array.isArray(input.items), 'Invalid quotation products.')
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
    const hsn = read(item, 'hsn', 8)
    check(!hsn || /^\d{4}(\d{2}){0,2}$/.test(hsn), 'Enter an HSN code of 4, 6 or 8 digits.')
    const product = {
      id, name, ...(item.hsn !== undefined && { hsn }), ...(brand && { brand }), description: read(item, 'description', 1000),
      quantity, sgst, cgst, ...(igst && { igst }),
    }
    check(typeof quantity === 'string' && (quantity === '' || (Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0)),
      'Check the product quantity.')
    check([sgst, cgst].every(rate => [0, 9, 18].includes(rate)) && sgst + cgst <= 18, 'Check the tax rates.')
    if (item.inclusiveAmount !== undefined) {
      const gross = price(item.inclusiveAmount)
      check(!item.inclusive, 'Check the tax-inclusive amount.')
      const line = reverseAmounts(gross, Number(quantity || 1), igst || sgst, cgst)
      return { ...product, price: line.price, inclusiveAmount: item.inclusiveAmount }
    }
    if (item.price !== '') price(item.price)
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
    const ticketKey = read(req.body, 'ticketKey', 36)
    if (ticketKey) return res.json(await ticketQuotations(ticketKey))
    if (req.body?.groupTickets === true && !ticketId) {
      return res.json(await readHistory(['group', term, page, order],
        () => groupedHistory(term, page, order)))
    }
    res.json(await readHistory([ticketId, term, page, order, includeCounts],
      () => historyPage(ticketId, term, page, order, includeCounts)))
  })

  const links = `LEFT JOIN quotation_ticket_links l ON l.quoteId=q.id
       LEFT JOIN ticket_identities i ON i.ticketKey=l.ticketKey
       LEFT JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}`

  async function ticketQuotations(ticketKey) {
    const source = await hasEarlierRecords(db) ? current + ' UNION ALL ' + legacy : current
    const [rows] = await db.query(
      `SELECT q.details, q.revision, q.legacy, t.id AS linkedId, t.requestType, t.advanceAmount,
              t.archivedAt, i.ticketKey, l.ticketDate,
              JSON_VALUE(s.details,'$.acceptedQuote.number') AS acceptedNumber,
              JSON_VALUE(s.details,'$.acceptedQuote.id') AS acceptedId,
              JSON_EXTRACT(s.details,'$.signatures') IS NOT NULL AS signed
       FROM (${source}) q ${links} LEFT JOIN service_reports s ON s.ticketId=t.id
       WHERE i.ticketKey=? AND t.id IS NOT NULL ORDER BY q.saved DESC, q.id DESC`, [ticketKey])
    const first = rows[0]
    check(first, 'Ticket changed. Reopen Quotation History.', 409)
    return {
      ticketId: first.linkedId, advance: first.advanceAmount, signed: Boolean(first.signed),
      onCall: first.requestType === onCallRequest, reportType: quotationReportType(first.requestType),
      sale: requestLabel(first.requestType) === 'Sales',
      archived: Boolean(first.archivedAt),
      rows: rows.flatMap(row => {
        const quote = decode(row.details)
        return [publicQuote(quote), ...(quote.earlierVersions ?? [])].map((item, index) => ({
          quote: item, revision: Number(row.revision), legacy: Boolean(Number(row.legacy)),
          archived: index > 0, accepted: requestLabel(row.requestType) === 'Sales'
            ? quote.deliveryAcceptedNumber === item.number
            : row.acceptedId === item.id && row.acceptedNumber === item.number,
          link: { id: row.linkedId, ticketKey: row.ticketKey, ticketDate: row.ticketDate },
        }))
      }),
    }
  }

  // Rank matching keys before paging so a ticket never straddles register pages.
  async function groupedHistory(term, page, order) {
    const earlier = await hasEarlierRecords(db)
    const source = earlier ? current + ' UNION ALL ' + legacy : current
    const keys = earlier ? '(' + source + ')' : 'quotation_records'
    const saved = earlier ? 'q.saved' : 'q.updatedAt'
    const group = 'PARTITION BY IF(t.id IS NULL, q.id, i.ticketKey), t.id IS NULL'
    const matches = term ? '(INSTR(q.searchText,?)>0 OR INSTR(t.id,?)>0)' : '1'
    // Search across the ticket, but display the accepted issue first.
    const acceptedNumber = `CASE WHEN t.requestType IN ('Product sales','Sales')
      THEN ${salesAcceptance} ELSE JSON_VALUE(s.details,'$.acceptedQuote.number') END`
    const [rows] = await db.query(
      `WITH ranked AS (
         SELECT q.id, MAX(${saved}) OVER (${group}) AS saved,
                ${acceptedNumber} AS acceptedNumber,
                MAX(${matches}) OVER (${group}) AS matched,
                ROW_NUMBER() OVER (${group}
                  ORDER BY (${acceptedNumber}) IS NOT NULL DESC, ${matches} DESC, ${saved} DESC, q.id DESC) AS positionInTicket
         FROM ${keys} q ${links}
         LEFT JOIN service_reports s ON s.ticketId=t.id AND JSON_VALUE(s.details,'$.acceptedQuote.id')=q.id
         WHERE ${earlier ? '1' : 'q.revision>0'}
       ), pageKeys AS (
         SELECT id, saved, acceptedNumber, COUNT(*) OVER () AS total FROM ranked WHERE positionInTicket=1 AND matched
         ORDER BY saved ${order}, id ${order} LIMIT ? OFFSET ?
       )
       SELECT q.details, q.revision, q.legacy, t.id AS linkedId, t.requestType, i.ticketKey, l.ticketDate, p.total, p.acceptedNumber
       FROM pageKeys p JOIN (${source}) q ON q.id=p.id ${links}
       ORDER BY p.saved ${order}, p.id ${order}`,
      [...(term ? [term, term, term, term] : []), pageSize, (page - 1) * pageSize])
    return registerPage(rows)
  }

  async function historyPage(ticketId, term, page, order, includeCounts) {
    const includeEarlier = await hasEarlierRecords(db)
    const sql = includeEarlier ? current + ' UNION ALL ' + legacy : current
    // Read the current ticket number from the permanent association, independently
    // of the number printed in the original document or present in its search text.
    const filter = ticketId ? 't.id=?' : '(INSTR(q.searchText,?)>0 OR INSTR(t.id,?)>0)'
    // For the unfiltered current register, page the ordered keys before
    // joining large JSON documents. The scalar count uses the same snapshot.
    const simple = !includeEarlier && !ticketId && !term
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
    return registerPage(rows, counts)
  }

  function registerPage(rows, counts) {
    return {
      total: rows[0]?.total ?? 0, pageSize, counts,
      rows: rows.map(row => {
        const quote = decode(row.details)
        const sale = requestLabel(row.requestType) === 'Sales'
        const number = sale ? quote.deliveryAcceptedNumber : row.acceptedNumber
        const accepted = number && quote.earlierVersions?.find(item => item.number === number)
        return {
          ...(accepted && { acceptedQuote: publicQuote(accepted) }),
          legacy: Number(row.legacy) === 1, revision: Number(row.revision),
          link: row.linkedId ? { id: row.linkedId, ticketKey: row.ticketKey, ticketDate: row.ticketDate } : null,
          ...(row.requestType === onCallRequest && { onCall: true }),
          sale, reportType: quotationReportType(row.requestType),
          quote: publicQuote(quote),
        }
      }),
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
