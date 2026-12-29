import { ticketAmc, unverifiedAmc } from '../frontend/src/amcCoverage.js'

const key = number => number?.toUpperCase()

// Project current dates without rewriting the ticket that a customer or engineer
// signed. Only read coverage metadata, including on a batch of approval checks.
export async function currentAmcs(db, tickets, lock = false) {
  const linked = tickets.filter(t => t.requestType === 'AMC')
  if (!linked.length) return tickets
  const [rows] = await db.query(
    `SELECT ticketId, contractNo, signedPdf IS NOT NULL AS finalized,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.customer.key')) AS customer,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.type')) AS kind,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.previous')) AS previous,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.start')) AS start,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.expiry')) AS expiry,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.coverageRevision')) AS coverageRevision,
            JSON_EXTRACT(details,'$.deletedAt') IS NOT NULL AS removed
       FROM amc_contracts WHERE ticketId IN (?) OR contractNo IN (?)
       ${lock ? 'LOCK IN SHARE MODE' : ''}`,
    [linked.map(t => t.id), linked.map(t => t.amcNumber || null)],
  )
  const owners = new Map(rows.map(row => [row.ticketId, row]))
  const numbers = new Map(rows.map(row => [key(row.contractNo), row]))
  return tickets.map(ticket => {
    if (ticket.requestType !== 'AMC') return ticket
    const valid = row => row && !row.removed && row.customer === ticket.customer &&
      (ticket.customer || row.ticketId === ticket.id)
    const renewal = ticket.amcType === 'AMC Renewal'
    const own = owners.get(ticket.id)
    const source = numbers.get(key(ticket.amcNumber))
    // A renewal's reference is the preceding AMC. Only its own new contract
    // can describe renewed coverage. Service tickets may point at either one.
    const reference = renewal ? source : own ?? source
    const live = renewal ? own : reference
    const current = { ...ticket }
    if (valid(own)) current.amcOwned = true
    if (valid(reference)) {
      current.amcNumber = reference.contractNo
      current.amcExpiry = reference.expiry
      current.amcLinked = true
      if (reference.coverageRevision) current.coverageRevision = reference.coverageRevision
    } else if (reference) {
      current.amcExpiry = null
    }
    const amc = ticketAmc(current)
    if (valid(live) && (!renewal || (live.kind === 'Renewal' && key(live.previous) === key(ticket.amcNumber)))) {
      Object.assign(amc, {
        number: live.contractNo, start: live.start, expiry: live.expiry,
        status: live.finalized ? 'signed' : amc.status,
      })
    }
    return { ...current, amc }
  })
}

export async function currentAmc(db, ticket, lock = false) {
  return (await currentAmcs(db, [ticket], lock))[0]
}

export async function amcCoverage(db, ticket, lock = false) {
  return (await currentAmc(db, ticket, lock)).amc ?? unverifiedAmc()
}
