import { decode } from './signing/validation.js'
import { ticketAmc, unverifiedAmc } from '../frontend/src/amcCoverage.js'

// Renewal tickets keep the previous number. Only their own contract can supply the new one.
export async function amcCoverage(db, ticket) {
  if (ticket.requestType !== 'AMC') return unverifiedAmc()
  const amc = ticketAmc(ticket)
  const renewal = ticket.amcType === 'AMC Renewal'
  const [[row]] = await db.execute(
    `SELECT ticketId, contractNo, details, signedPdf IS NOT NULL AS finalized
       FROM amc_contracts WHERE ticketId=? OR contractNo=?
       ORDER BY (ticketId=?) DESC LIMIT 1`,
    [ticket.id, amc.number || null, ticket.id],
  )
  if (!row) return amc
  const d = decode(row.details)
  if (d.deletedAt || d.customer.key !== ticket.customer ||
      (!ticket.customer && row.ticketId !== ticket.id) ||
      (renewal && (d.type !== 'Renewal' || d.previous !== ticket.amcNumber)) ||
      (!renewal && amc.number && row.contractNo !== amc.number)) return amc
  return {
    ...amc, number: row.contractNo, start: d.start, expiry: d.expiry,
    status: row.finalized ? 'signed' : amc.status,
  }
}
