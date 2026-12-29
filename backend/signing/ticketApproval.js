import { randomBytes } from 'node:crypto'
import { customerKey } from '../../shared/customerKey.mjs'
import { requestLabel, serviceLabel } from '../../shared/recordOptions.mjs'
import { serviceTerms } from '../../frontend/src/serviceTerms.js'
import { warrantyTerms } from '../../frontend/src/warrantyTerms.js'
import { amcTerms } from '../../frontend/src/amcTerms.js'
import { ticketProductBatch, ticketProducts } from '../products/tickets.js'
import { ticketTimestamp } from '../readModels.js'
import { ticketVersion, transaction } from '../recordVersions.js'
import { agreementRecipient } from './mail.js'
import { check, decode, digest, invalid, tokenHash } from './validation.js'

const termsByService = {
  'On-Call Service': serviceTerms,
  AMC: amcTerms,
  Warranty: warrantyTerms,
}

// The customer approves the displayed details, not internal status, feedback or routing.
function reviewOf(ticket, lines) {
  const type = requestLabel(ticket.requestType)
  const service = type === 'Service' ? serviceLabel(ticket.requestType) : null
  const summary = {
    ticketId: ticket.id,
    name: ticket.name,
    contact: ticket.contact,
    requestType: ticket.requestType,
    issue: ticket.issue,
    products: lines.map(({ product, brand, model, quantity, problem, serials }) => ({
      product,
      brand,
      model,
      quantity,
      problem,
      ...(service !== 'On-Call Service' && { serials }),
    })),
    promisedAt: ticket.promisedAt && ticketTimestamp(ticket.promisedAt),
    approximateServiceCharge: ticket.approximateServiceCharge,
    advanceAmount: ticket.advanceAmount,
    ...(service === 'Warranty' && {
      invoiceNumber: ticket.invoiceNumber,
      invoiceDate: ticket.invoiceDate,
    }),
    ...(service === 'AMC' && {
      amcType: ticket.amcType,
      amcNumber: ticket.amcNumber,
      amcExpiry: ticket.amcExpiry,
    }),
    terms: termsByService[service],
  }
  const consent =
    'I have reviewed and approve this ticket' +
    (service
      ? ' and agree to the ' +
        (service === 'On-Call Service' ? 'Service' : service) +
        ' Terms and Conditions'
      : '') +
    '. I agree that iTech may save my signature with this ticket for staff to view.' +
    (service === 'AMC' ? ' This does not create or renew an AMC.' : '')
  const hash = digest(
    JSON.stringify([
      customerKey(ticket),
      ticket.email,
      ticket.address,
      ticket.mobile,
      ticket.createdAt,
      summary,
      consent,
    ]),
  )
  return { summary, consent, hash }
}

// Creation signatures follow the original customer, even after edits.
export function signatureCustomer(ticket) {
  return digest(JSON.stringify([customerKey(ticket), ticket.name]))
}

// Check one bounded search batch at a time. Never select drawings or link tokens for the register.
export async function addTicketApprovals(db, rows) {
  if (!rows.length) return
  const [records] = await db.query(
    `SELECT t.id, t.customer, t.historyKey, t.name, t.contact, t.mobile, t.email, t.address,
            t.createdAt, t.requestType, t.issue, t.product, t.brand, t.model, t.promisedAt,
            t.invoiceNumber, t.invoiceDate, t.amcType, t.amcNumber, t.amcExpiry,
            t.approximateServiceCharge, t.advanceAmount, s.customerHash, a.reviewHash, a.signedAt,
            (a.tokenHash IS NOT NULL AND a.expiresAt > UTC_TIMESTAMP(3)) AS waiting
       FROM tickets t
       LEFT JOIN ticket_signatures s ON s.ticketId = t.id
       LEFT JOIN ticket_approvals a ON a.id = (
         SELECT lastApproval.id FROM ticket_approvals lastApproval
         WHERE lastApproval.ticketId = t.id ORDER BY lastApproval.id DESC LIMIT 1
       )
       WHERE t.id IN (?) AND (s.ticketId IS NOT NULL OR a.id IS NOT NULL)`,
    [rows.map(row => row.id)],
  )
  const states = new Map()
  const emailed = []
  for (const record of records) {
    if (record.customerHash?.equals(signatureCustomer(record))) states.set(record.id, 'approved')
    else if (record.signedAt || record.waiting) emailed.push(record)
  }
  const products = await ticketProductBatch(db, emailed)
  for (const record of emailed) {
    if (record.reviewHash.equals(reviewOf(record, products.get(record.id)).hash)) {
      states.set(record.id, record.signedAt ? 'approved' : 'waiting')
    }
  }
  for (const row of rows) row.customerApproval = states.get(row.id) ?? 'not-approved'
}

async function latest(db, id) {
  const [[row]] = await db.execute(
    `SELECT *, expiresAt > UTC_TIMESTAMP(3) AS active FROM ticket_approvals
     WHERE ticketId = ? ORDER BY id DESC LIMIT 1`,
    [id],
  )
  return row
}

export async function ticketApprovalStatus(db, ticket, lines) {
  const row = await latest(db, ticket.id)
  if (!row || !row.reviewHash.equals(reviewOf(ticket, lines).hash)) return null
  if (row.signedAt)
    return {
      signedAt: row.signedAt.replace(' ', 'T') + 'Z',
      signer: row.signer,
      strokes: decode(row.strokes),
    }
  if (row.correction) return { correction: row.correction }
  return row.active && row.tokenHash ? { pending: true } : null
}

async function lockedTicket(connection, id) {
  const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id = ? AND archivedAt IS NULL FOR UPDATE', [id])
  check(ticket, invalid, 410)
  const lines = await ticketProducts(connection, ticket)
  return { ticket, lines, ...reviewOf(ticket, lines) }
}

export function ticketApprovals(db, hours) {
  async function invite(id, version, origin, send) {
    check(
      origin?.startsWith('https://'),
      'Set up the HTTPS customer signing address before sending.',
      409,
    )
    await transaction(db, async (connection) => {
      const { ticket, lines, hash } = await lockedTicket(connection, id)
      check(version === ticketVersion(ticket, lines), 'Ticket changed. Reopen it before sending.', 409)
      const [[original]] = await connection.execute(
        'SELECT customerHash FROM ticket_signatures WHERE ticketId = ?',
        [id],
      )
      const identity = signatureCustomer(ticket)
      const previous = await latest(connection, id)
      check(
        !original?.customerHash.equals(identity) &&
          !(previous?.signedAt && previous.reviewHash.equals(hash)),
        'This ticket is already approved. Reopen it to see the signature.',
        409,
      )
      check(ticket.email?.trim(), 'Add a customer email address to the ticket first.')
      const recipient = agreementRecipient(ticket.email)
      const token = randomBytes(32).toString('base64url')
      const expiresAt = new Date(Date.now() + hours * 3600000)
        .toISOString()
        .slice(0, 23)
        .replace('T', ' ')
      // Only the latest invitation can be used. A rejected send rolls back the replacement.
      await connection.execute(
        'INSERT INTO ticket_approvals (ticketId, tokenHash, reviewHash, expiresAt) VALUES (?,?,?,?)',
        [ticket.id, tokenHash(token), hash, expiresAt],
      )
      await send(
        {
          agreement: {
            recipient,
            name: ticket.name,
            contact: ticket.contact,
            ticketId: ticket.id,
            requestType: ticket.requestType,
          },
          expiresAt,
        },
        origin + '/sign/#approval.' + token,
      )
    })
  }

  async function customer(action, token, input) {
    const key = tokenHash(token)
    const [[match]] = await db.execute('SELECT ticketId FROM ticket_approvals WHERE tokenHash = ?', [
      key,
    ])
    check(match, invalid, 410)
    return transaction(db, async (connection) => {
      const { hash, summary, consent } = await lockedTicket(connection, match.ticketId)
      const row = await latest(connection, match.ticketId)
      check(row?.active && row.tokenHash?.equals(key) && row.reviewHash.equals(hash), invalid, 410)
      if (action === 'review') {
        await connection.execute(
          'UPDATE ticket_approvals SET viewedAt = UTC_TIMESTAMP(3) WHERE id = ?',
          [row.id],
        )
        return { summary, consent, expiresAt: row.expiresAt }
      }
      check(row.viewedAt, 'Review the ticket first.')
      if (action === 'correct') {
        await connection.execute(
          'UPDATE ticket_approvals SET tokenHash = NULL, correction = ? WHERE id = ?',
          [input.reason, row.id],
        )
        return { corrected: true }
      }
      check(action === 'sign' && input.rating === undefined)
      await connection.execute(
        `UPDATE ticket_approvals SET tokenHash = NULL, signedAt = UTC_TIMESTAMP(3), signer = ?, strokes = ?
         WHERE id = ?`,
        [input.name, JSON.stringify(input.strokes), row.id],
      )
      return { signed: true }
    })
  }

  return { invite, customer }
}
