import { randomBytes } from 'node:crypto'
import { ticketProductBatch, ticketProducts } from '../products/tickets.js'
import { ticketVersion, transaction } from '../recordVersions.js'
import { agreementRecipient } from './mail.js'
import { currentCreation, matchesReview, reviewOf, signatureCustomer } from './approvalReview.js'
import { check, decode, invalid, tokenHash } from './validation.js'
import { currentAmc, currentAmcs } from '../amcCoverage.js'

// Check one bounded search batch at a time. Never select drawings or link tokens for the register.
export async function addTicketApprovals(db, rows) {
  if (!rows.length) return
  const [records] = await db.query(
    `SELECT t.id, t.approvalRevision, t.type, t.gst, t.customer, t.historyKey, t.name, t.contact, t.mobile, t.email, t.address,
            t.createdAt, t.requestType, t.issue, t.product, t.brand, t.model, t.promisedAt,
            t.invoiceNumber, t.invoiceDate, t.amcType, t.amcNumber, t.amcExpiry,
            t.approximateServiceCharge, t.advanceAmount, s.customerHash, s.contentHash, a.reviewHash, a.signedAt,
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
  const candidates = records.filter(row => row.contentHash || row.signedAt || row.waiting)
  const products = await ticketProductBatch(db, candidates)
  for (const record of await currentAmcs(db, candidates)) {
    const review = reviewOf(record, products.get(record.id))
    if (currentCreation(record, record, review)) states.set(record.id, 'approved')
    else if ((record.signedAt || record.waiting) && matchesReview(record, review)) {
      states.set(record.id, record.signedAt ? 'approved' : 'waiting')
    }
  }
  for (const row of rows) row.customerApproval = states.get(row.id) ?? 'not-approved'
}

async function latest(db, id) {
  const [[row]] = await db.execute(
    `SELECT id, tokenHash, reviewHash, signedAt, signer, strokes, correction, viewedAt, expiresAt,
            expiresAt > UTC_TIMESTAMP(3) AS active FROM ticket_approvals
     WHERE ticketId = ? ORDER BY id DESC LIMIT 1`,
    [id],
  )
  return row
}

export async function approvalDetails(db, ticket, lines) {
  const [[signature]] = await db.execute(
    'SELECT customerHash, contentHash, strokes, signedAt FROM ticket_signatures WHERE ticketId = ?',
    [ticket.id],
  )
  const review = reviewOf(ticket, lines)
  const details = {}
  if (signature?.customerHash.equals(signatureCustomer(ticket))) {
    const strokes = decode(signature.strokes)
    const signedAt = signature.signedAt.replace(' ', 'T') + 'Z'
    if (currentCreation(signature, ticket, review)) {
      return { creationSignature: strokes, creationSignedAt: signedAt }
    }
    details.originalAcknowledgement = { strokes, signedAt }
  }
  const row = await latest(db, ticket.id)
  details.ticketApproval = matchesReview(row, review) ? emailStatus(row) : null
  return details
}

function emailStatus(row) {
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
  const current = await currentAmc(connection, ticket, true)
  return { ticket: current, lines, review: reviewOf(current, lines) }
}

export function ticketApprovals(db, hours) {
  async function invite(id, version, origin, send) {
    check(
      origin?.startsWith('https://'),
      'Set up the HTTPS customer signing address before sending.',
      409,
    )
    await transaction(db, async (connection) => {
      const { ticket, lines, review } = await lockedTicket(connection, id)
      check(version === ticketVersion(ticket, lines), 'Ticket changed. Reopen it before sending.', 409)
      const [[original]] = await connection.execute(
        'SELECT customerHash, contentHash FROM ticket_signatures WHERE ticketId = ?',
        [id],
      )
      const previous = await latest(connection, id)
      check(
        !currentCreation(original, ticket, review) &&
          !(previous?.signedAt && matchesReview(previous, review)),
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
        [ticket.id, tokenHash(token), review.hash, expiresAt],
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
      const { review } = await lockedTicket(connection, match.ticketId)
      const row = await latest(connection, match.ticketId)
      check(row?.active && row.tokenHash?.equals(key) && matchesReview(row, review), invalid, 410)
      if (action === 'review') {
        await connection.execute(
          'UPDATE ticket_approvals SET viewedAt = UTC_TIMESTAMP(3) WHERE id = ?',
          [row.id],
        )
        return { summary: review.summary, consent: review.consent, expiresAt: row.expiresAt }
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
        `UPDATE ticket_approvals SET tokenHash = NULL, signedAt = UTC_TIMESTAMP(3), signer = ?,
                strokes = ?, acknowledgement = ? WHERE id = ? AND signedAt IS NULL`,
        [input.name, JSON.stringify(input.strokes),
          JSON.stringify({ ...review.details, consent: review.consent, method: 'email' }), row.id],
      )
      return { signed: true }
    })
  }

  return { invite, customer }
}
