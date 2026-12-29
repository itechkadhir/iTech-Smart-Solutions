import { randomUUID } from 'node:crypto'
import { ticketVersion } from './recordVersions.js'
import { decode, text, validateInk } from './signing/validation.js'
import { warrantyVersion } from '../frontend/src/warrantyTerms.js'

// Status and priority are internal workflow fields, not part of the signed document.
function contentVersion(row, products) {
  return ticketVersion({ ...row, status: null, priority: null }, products)
}

export async function loadEngineer(db, row, products) {
  const [[saved]] = await db.execute(
    'SELECT signature FROM ticket_engineer_signatures WHERE ticketId = ? AND contentVersion = ?',
    [row.id, contentVersion(row, products)],
  )
  return saved ? decode(saved.signature) : null
}

// Caller holds the parent ticket lock. A separate revision protects seal edits and clearing.
export async function updateEngineer(db, row, products, input, check, currentTicket) {
  const current = await loadEngineer(db, row, products)
  check(input?.revision === (current?.revision ?? null), 'Signature changed. Reopen the ticket.', 409)
  if (input.action === 'clear') {
    check(current, 'No current signature to clear.', 409)
    await db.execute('DELETE FROM ticket_engineer_signatures WHERE ticketId = ?', [row.id])
    return null
  }
  check(typeof input.sealed === 'boolean', 'Choose whether to apply the company seal.')
  let signature
  if (input.action === 'seal') {
    check(current, 'Sign the ticket first.', 409)
    signature = { ...current, sealed: input.sealed }
  } else {
    check(input.action === 'sign' && !current, 'Clear the existing signature before signing again.', 409)
    try {
      signature = {
        name: text(input.name, 120, 'the engineer name'),
        strokes: validateInk(input.strokes),
        signedAt: new Date().toISOString(),
        sealed: input.sealed,
        ...(row.requestType === 'Warranty' && { warrantyVersion }),
        ...(row.requestType === 'AMC' && {
          amc: currentTicket.amc,
          amcReference: { number: currentTicket.amcNumber, expiry: currentTicket.amcExpiry },
        }),
      }
    } catch (error) {
      if (error.safe) check(false, error.message)
      throw error
    }
  }
  signature.revision = randomUUID()
  await db.execute(
    'INSERT INTO ticket_engineer_signatures (ticketId, contentVersion, signature) VALUES (?, ?, ?) ' +
      'ON DUPLICATE KEY UPDATE contentVersion = VALUES(contentVersion), signature = VALUES(signature)',
    [row.id, contentVersion(row, products), JSON.stringify(signature)],
  )
  return signature
}
