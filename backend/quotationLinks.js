import { randomUUID } from 'node:crypto'
import { decode } from './signing/validation.js'

// The ticket number is editable. Only the identity table follows renames.
// The original number/date stay with the issued quotation.
export const ticketDay = "DATE_FORMAT(date + INTERVAL 330 MINUTE, '%Y-%m-%d')"
export const unmodified = "NOT EXISTS (SELECT 1 FROM quotation_records r WHERE r.id=CONCAT('legacy-',quotations.id))"

export async function hasEarlierRecords(db) {
  const [tables] = await db.query(
    "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='quotations' AND TABLE_COMMENT='itech.quotations.v1'",
  )
  return tables.length > 0
}

const identity = `JOIN quotation_ticket_links l ON l.quoteId=q.id
  JOIN ticket_identities i ON i.ticketKey=l.ticketKey`
export const sameCustomer = `BINARY t.customer=BINARY l.customer
  AND (l.matchName IS NULL OR BINARY t.name=BINARY l.matchName)`

// Protect linked documents on archive, even when a reassignment means the
// new customer must not see the earlier customer's quotations.
export async function linkedQuotationKeys(db, ids, earlier) {
  const source = 'SELECT id, revision FROM quotation_records WHERE revision>0' +
    (earlier ? ` UNION ALL SELECT CONCAT('legacy-',id), 0 FROM quotations WHERE ${unmodified}` : '')
  const [rows] = await db.query(
    `SELECT q.id, q.revision FROM (${source}) q ${identity}
     WHERE i.ticketId IN (?) ORDER BY q.id`, [ids],
  )
  return rows
}

// Sales has no service report. Keep its acceptance on the quotation series.
// For a project, the report identifies the exact accepted issue, including older revisions.
export const salesAcceptance = "JSON_VALUE(q.details,'$.deliveryAcceptedNumber')"
export async function challanQuotation(db, ticketId, sale, savedId = null) {
  const number = sale ? salesAcceptance : "JSON_VALUE(s.details,'$.acceptedQuote.number')"
  const [[row]] = await db.execute(
    `SELECT q.id, q.details, ${number} AS acceptedNumber FROM quotation_records q ${identity}
     JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}
     ${sale ? '' : "LEFT JOIN service_reports s ON s.ticketId=t.id AND JSON_VALUE(s.details,'$.acceptedQuote.id')=q.id"}
     WHERE i.ticketId=? AND q.revision>0 AND (${number} IS NOT NULL OR q.id=?)
     ORDER BY acceptedNumber IS NOT NULL DESC LIMIT 1`, [ticketId, savedId],
  )
  if (!row) return null
  const quote = decode(row.details)
  // A pre-existing project draft can still finish its original handover.
  if (!row.acceptedNumber && row.id === savedId) return { id: row.id, quote }
  const issue = [quote, ...(quote.earlierVersions ?? [])].find(item =>
    item.number === row.acceptedNumber && item.response === 'Accepted')
  return issue ? { id: row.id, quote: issue } : null
}

const changed = 'The ticket or its customer changed. Unlink or select the ticket again.'

// Caller saves the document and its link in one transaction, taking the same
// parent ticket lock used for rename and archive. Never trust a browser key alone.
export async function resolveQuotationLink(db, q, input, editing, { check, read }) {
  const explicit = input.ticketId !== undefined
  if (explicit) q.ticketId = read(input, 'ticketId', 100)
  const number = explicit ? q.ticketId : q.reference
  if (!number || number.length > 100) return null

  const [previous] = editing ? await db.execute(
    `SELECT l.*, i.ticketId AS currentId FROM quotation_ticket_links l
       LEFT JOIN ticket_identities i ON i.ticketKey=l.ticketKey WHERE l.quoteId=?`, [q.id],
  ) : [[]]
  const prior = previous[0]
  const selected = input.ticketKey
  const sameNumber = prior?.issuedId === number
  const retaining = selected
    ? selected === prior?.ticketKey && (!explicit || sameNumber)
    : sameNumber
  if (retaining && !prior.ticketKey) {
    check(!explicit, changed, 409)
    return null
  }

  const [[ticket]] = await db.execute(
    `SELECT t.id, t.customer, t.name, t.archivedAt, i.ticketKey, ${ticketDay} AS day
       FROM tickets t LEFT JOIN ticket_identities i ON i.ticketId=t.id WHERE t.id=? FOR UPDATE`,
    [retaining ? prior.currentId : number],
  )
  if (!explicit && !retaining && !selected &&
      (!ticket || ticket.id !== number || !q.name || ticket.name !== q.name)) return null
  check(ticket && !ticket.archivedAt, changed, 409)
  if (explicit) check(ticket.customer === input.ticketCustomer, changed, 409)
  else if (!q.name || ticket.name !== q.name) return null
  if (retaining) {
    check(ticket.customer === prior.customer && (prior.matchName == null || ticket.name === prior.matchName),
      changed, 409)
  } else {
    check(ticket.id === number, changed, 409)
  }
  // Support tickets inserted by older clients before identities were available.
  const ticketKey = ticket.ticketKey ?? randomUUID()
  if (!ticket.ticketKey) {
    await db.execute('INSERT INTO ticket_identities (ticketId,ticketKey) VALUES (?,?)', [ticket.id, ticketKey])
  }
  check((!selected || selected === ticketKey) && (!retaining || prior.ticketKey === ticketKey), changed, 409)
  const ticketDate = retaining ? prior.ticketDate : ticket.day
  if (explicit) {
    q.ticketCustomer = ticket.customer
    q.ticketDate = ticketDate
  }
  return { ticketKey, ticketDate, customer: ticket.customer, matchName: ticket.customer ? null : ticket.name }
}

export async function saveQuotationLink(db, q, link) {
  const number = q.ticketId ?? q.reference
  await db.execute(
    `INSERT INTO quotation_ticket_links (quoteId,ticketKey,issuedId,ticketDate,customer,matchName)
       VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE ticketKey=VALUES(ticketKey),
       issuedId=VALUES(issuedId),ticketDate=VALUES(ticketDate),customer=VALUES(customer),matchName=VALUES(matchName)`,
    [q.id, link?.ticketKey ?? null, number?.length <= 100 ? number : null,
      link?.ticketDate ?? null, link?.customer ?? null, link?.matchName ?? null],
  )
}
