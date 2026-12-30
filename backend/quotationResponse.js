import { transaction } from './recordVersions.js'
import { decode } from './signing/validation.js'
import { sameCustomer, salesAcceptance } from './quotationLinks.js'
import { quoteTotals } from '../frontend/src/quotation.js'
import { serviceReportVersion } from '../frontend/src/serviceReportTerms.js'
import { validateReport } from './serviceReports.js'
import { quotationReportType, requestLabel, requiresQuotationRevision } from '../shared/recordOptions.mjs'

const changed = 'Quotation changed. Refresh Quotation History and try again.'

// Keep issued versions separate from optimistic save counters and editable browser input.
export function publicQuote({ earlierVersions, ...quote }) {
  return quote
}

export async function retainVersions(db, quote, revision, link, revise, check) {
  if (!revision) return
  const [[row]] = await db.execute(
    `SELECT q.details, l.ticketKey, t.requestType
     FROM quotation_records q LEFT JOIN quotation_ticket_links l ON l.quoteId=q.id
     LEFT JOIN ticket_identities i ON i.ticketKey=l.ticketKey
     LEFT JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}
     WHERE q.id=? AND q.revision=? FOR UPDATE`, [quote.id, revision])
  check(row, changed, 409)
  const prior = decode(row.details)
  const reportType = quotationReportType(row.requestType)
  const sale = requestLabel(row.requestType) === 'Sales'
  const issued = requiresQuotationRevision(prior, { reportType, sale })
  if (!issued && !prior.series && !prior.response) {
    check(!revise, changed, 409)
    return
  }
  check(link && link.ticketKey === row.ticketKey && (reportType || sale),
    'Keep the original ticket and customer when revising a quotation.', 409)
  check(Boolean(issued) === revise, 'Use Revise Quotation to change a sent quotation.', 409)
  const earlier = prior.earlierVersions ?? []
  if (issued) {
    const snapshot = publicQuote(prior)
    delete snapshot.acceptedEarlier
    delete snapshot.deliveryAcceptedNumber
    earlier.push(snapshot)
  }
  if (prior.deliveryAcceptedNumber) quote.deliveryAcceptedNumber = prior.deliveryAcceptedNumber
  if (prior.response === 'Accepted') quote.acceptedEarlier = prior.number
  else if (prior.acceptedEarlier) quote.acceptedEarlier = prior.acceptedEarlier
  const series = prior.series || prior.number
  check(quote.number === series + '-R' + earlier.length, 'Check the revision number.', 409)
  Object.assign(quote, { series, issue: earlier.length, earlierVersions: earlier })
}

async function linked(db, id, check, lock = false) {
  const [[row]] = await db.execute(
    `SELECT t.id, DATE_FORMAT(t.date + INTERVAL 330 MINUTE, '%Y-%m-%d') AS day, t.product, t.brand, t.model, t.requestType, i.ticketKey,
            q.revision, q.details, l.ticketDate, t.advanceAmount,
            JSON_VALUE(s.details,'$.acceptedQuote.number') AS acceptedNumber,
            JSON_VALUE(s.details,'$.acceptedQuote.id') AS acceptedId,
            JSON_EXTRACT(s.details,'$.signatures') IS NOT NULL AS signed
     FROM quotation_records q JOIN quotation_ticket_links l ON l.quoteId=q.id
     JOIN ticket_identities i ON i.ticketKey=l.ticketKey
     JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}
     LEFT JOIN service_reports s ON s.ticketId=t.id
     WHERE q.id=? AND q.revision>0 AND t.archivedAt IS NULL${lock ? ' FOR UPDATE' : ''}`, [id])
  const reportType = quotationReportType(row?.requestType)
  const sale = requestLabel(row?.requestType) === 'Sales'
  check(reportType || sale, 'Reopen the linked On-Call, Project or Sales ticket.', 409)
  if (sale) {
    const [[accepted]] = await db.execute(
      `SELECT q.id, ${salesAcceptance} AS number FROM quotation_records q
       JOIN quotation_ticket_links l ON l.quoteId=q.id
       JOIN ticket_identities i ON i.ticketKey=l.ticketKey
       JOIN tickets t ON t.id=i.ticketId AND ${sameCustomer}
       WHERE l.ticketKey=? AND q.revision>0 AND ${salesAcceptance} IS NOT NULL${lock ? ' FOR UPDATE' : ''}`,
      [row.ticketKey])
    row.acceptedId = accepted?.id
    row.acceptedNumber = accepted?.number
  }
  return { ...row, sale, reportType, quote: decode(row.details) }
}

function supersede(quote) {
  delete quote.acceptedEarlier
  delete quote.deliveryAcceptedNumber
  for (const version of [quote, ...(quote.earlierVersions ?? [])]) {
    if (version.response === 'Accepted') version.response = 'Superseded'
  }
}

async function applyToReport(db, ticket, quote, check) {
  const [[saved]] = await db.execute('SELECT details FROM service_reports WHERE ticketId=? FOR UPDATE', [ticket.id])
  const report = saved ? decode(saved.details) : {
    date: ticket.day, serial: ticket.id, serviceType: ticket.reportType,
    product: [ticket.product, ticket.brand, ticket.model].filter(Boolean).join(' '),
    action: '', recommendation: '', engineer: 'R. Kadhirvelan', otherEngineer: '', callStatus: '',
  }
  check(!report.signatures, 'This report is signed. Its charges cannot be replaced.', 409)
  check(report.serviceType === ticket.reportType, 'The saved report belongs to a different ticket type.', 409)
  const totals = quoteTotals(quote, true)
  check(!totals.error, totals.error)
  // Only the accepted snapshot can replace pricing. Keep notes, receipt status and work details.
  delete report.pricing
  delete report.reportProducts
  Object.assign(report, {
    charges: '', includeGST: false, serviceReportVersion,
    acceptedQuote: { id: quote.id, number: quote.number, acceptedAt: quote.respondedAt, ...totals },
  })
  const error = validateReport(report)
  check(!error, error)
  const json = JSON.stringify(report)
  check(Buffer.byteLength(json) < 220000, 'Too many quotation details for a signed report. Shorten descriptions.')
  await db.execute(
    'INSERT INTO service_reports (ticketId, details) VALUES (?, ?) ON DUPLICATE KEY UPDATE details=VALUES(details)',
    [ticket.id, json])
}

export function registerResponses(app, db, { check, read }) {
  app.post('/api/quotations/revisions', async (req, res) => {
    const ticket = await linked(db, read(req.body, 'id', 36), check)
    const { quote, revision, id, ticketKey, ticketDate } = ticket
    // Earlier records may still carry an old acceptance. The report is authoritative.
    const accepted = ticket.acceptedId === quote.id ? ticket.acceptedNumber : null
    for (const version of [quote, ...(quote.earlierVersions ?? [])]) {
      if (version.response === 'Accepted' && version.number !== accepted) version.response = 'Superseded'
    }
    res.json({ quote: publicQuote(quote), revision, advance: ticket.advanceAmount, signed: Boolean(ticket.signed),
      accepted, link: { id, ticketKey, ticketDate },
      earlier: quote.earlierVersions ?? [] })
  })

  app.post('/api/quotations/response', async (req, res) => {
    const id = read(req.body, 'id', 36)
    const { response, revision, number } = req.body
    check(['Accepted', 'Not Accepted', 'Pending'].includes(response), 'Choose a customer response.')
    await transaction(db, async connection => {
      const ticket = await linked(connection, id, check, true)
      const { quote } = ticket
      const version = number === undefined || number === quote.number ? quote :
        quote.earlierVersions?.find(item => item.number === number)
      check(ticket.revision === revision && version?.emailedAt && version.signature && version.id === id, changed, 409)
      const expected = req.body.expectedAccepted
      if (expected !== undefined) {
        check(expected === null ? !ticket.acceptedId :
          expected.id === ticket.acceptedId && expected.number === ticket.acceptedNumber,
        'The accepted quotation changed. Reopen View Quotation before continuing.', 409)
      }
      check(response === 'Accepted' || ['Pending', 'Not Accepted'].includes(version.response || 'Pending'), changed, 409)
      check(ticket.acceptedId !== id || ticket.acceptedNumber !== version.number, changed, 409)
      if (response === 'Accepted') {
        supersede(quote)
        if (version !== quote) quote.acceptedEarlier = version.number
        // A different quotation series on this ticket can also have an accepted older issue.
        if (ticket.acceptedId && ticket.acceptedId !== id) {
          const [[previous]] = await connection.execute(
            `SELECT q.details FROM quotation_records q JOIN quotation_ticket_links l ON l.quoteId=q.id
             WHERE q.id=? AND l.ticketKey=? AND q.revision>0 FOR UPDATE`, [ticket.acceptedId, ticket.ticketKey])
          if (previous) {
            const other = decode(previous.details)
            supersede(other)
            await connection.execute('UPDATE quotation_records SET details=?, revision=revision+1 WHERE id=?',
              [JSON.stringify(other), ticket.acceptedId])
          }
        }
      }
      version.response = response
      version.respondedAt = new Date().toISOString()
      if (response === 'Accepted') {
        if (ticket.sale) quote.deliveryAcceptedNumber = version.number
        else await applyToReport(connection, ticket, version, check)
      }
      await connection.execute('UPDATE quotation_records SET details=?, revision=revision+1 WHERE id=?',
        [JSON.stringify(quote), id])
    })
    res.json({ response })
  })
}
