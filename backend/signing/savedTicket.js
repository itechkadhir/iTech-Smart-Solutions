import { allowsTicketApproval } from '../../shared/recordOptions.mjs'
import { ticketProducts, insertTicketSignature } from '../products/tickets.js'
import { generation, signatureCustomer, ticketVersion, transaction } from '../recordVersions.js'
import { ticketTimestamp } from '../readModels.js'
import { consumeLink } from './approvalLinks.js'
import { check, fields, invalid, text } from './validation.js'

const changed = 'Ticket changed or already approved. Reopen View Tickets.'

async function unsignedTicket(db, target, lock = false) {
  const [[ticket]] = await db.execute(
    `SELECT t.*, s.creationKey, s.ticketId AS signedTicket
     FROM tickets t LEFT JOIN ticket_signatures s ON s.ticketId = t.id
     WHERE t.id = ?${lock ? ' FOR UPDATE' : ''}`,
    [target.id],
  )
  if (!ticket || !allowsTicketApproval(ticket.requestType) || ticket.signedTicket ||
      ticket.id !== target.id ||
      ticketVersion(ticket) !== target.version || generation(ticket) !== target.generation) return null
  return ticket
}

export async function prepareSavedTicket(db, target, publicReview = false) {
  fields(target, ['id', 'version', 'generation'])
  text(target.id, 100, 'a ticket ID')
  const values = await unsignedTicket(db, target)
  if (publicReview) check(values, invalid, 410)
  else check(values, changed, 409)
  const lines = await ticketProducts(db, values)
  if (values.promisedAt) values.promisedAt = ticketTimestamp(values.promisedAt)
  return { values, lines }
}

export async function checkSavedTicket(db, target) {
  check(await unsignedTicket(db, target), invalid, 410)
}

// Lock the same parent used by edits and deletes. An approval is an insert only.
export async function approveSavedTicket(db, target, signature, stillActive, linkId) {
  await transaction(db, async connection => {
    const ticket = await unsignedTicket(connection, target, true)
    check(ticket, changed, 409)
    await insertTicketSignature(connection, ticket.id, {
      ...signature,
      customerHash: signatureCustomer(ticket),
      creationKey: null,
    })
    if (linkId) await consumeLink(connection, linkId, target.id)
    check(stillActive(), invalid, 410)
  })
}
