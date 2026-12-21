import { randomBytes, randomUUID } from 'node:crypto'
import { check, consent, invalid, tokenHash } from './validation.js'
import { snapshotOf } from './snapshot.js'

function write(stream, event) {
  stream.write(JSON.stringify(event) + '\n')
}

async function readReport(db, id) {
  const [[row]] = await db.execute(
    `SELECT t.id,t.name,t.contact,t.mobile,t.email,t.address,t.issue,
            t.createdAt,r.details
       FROM tickets t JOIN service_reports r ON r.ticketId=t.id WHERE t.id=?`,
    [id],
  )
  check(row, invalid, 410)
  return { ...snapshotOf(row), created: String(row.createdAt) }
}

// Only routing metadata and the open staff response survive between requests.
// A signature is forwarded immediately. It never enters a queue, DB or file.
export function liveTransfers(db, config) {
  const sessions = new Map()
  const byTicket = new Map()

  function close(session, reason = 'closed') {
    if (sessions.get(session.id) !== session) return
    sessions.delete(session.id)
    byTicket.delete(session.ticketId)
    clearInterval(session.keepAlive)
    session.receipt?.finish(false)
    if (!session.stream.destroyed && !session.stream.writableEnded) {
      write(session.stream, { type: reason })
      session.stream.end()
    }
  }

  function active(id) {
    const session = sessions.get(id)
    check(
      session && session.deadline > Date.now() && !session.stream.destroyed,
      invalid,
      410,
    )
    return session
  }

  async function current(session) {
    const { snapshot, hash, created } = await readReport(db, session.ticketId)
    active(session.id)
    if (!hash.equals(session.hash) || created !== session.created) {
      close(session, 'changed')
      check(false, invalid, 410)
    }
    return snapshot
  }

  async function open(ticketId, stream) {
    const { snapshot, hash, created } = await readReport(db, ticketId)
    if (stream.destroyed) return
    const previous = byTicket.get(snapshot.ticket.id)
    if (previous) close(previous, 'replaced')
    check(sessions.size < 500, 'Too many open signing requests. Try again later.', 503)
    const token = randomBytes(32).toString('base64url')
    const id = tokenHash(token).toString('hex')
    const deadline = Date.now() + config.hours * 3600000
    const expiresAt = new Date(deadline).toISOString().replace('T', ' ').slice(0, 19)
    const session = {
      id,
      ticketId: snapshot.ticket.id,
      hash,
      created,
      stream,
      deadline,
      expiresAt,
    }
    sessions.set(id, session)
    byTicket.set(session.ticketId, session)
    stream.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
    stream.once('close', () => close(session))
    session.keepAlive = setInterval(() => {
      if (Date.now() >= deadline) close(session, 'expired')
      else stream.write('\n')
    }, 15000)
    write(stream, {
      type: 'ready',
      id,
      token,
      expiresAt,
      origin: config.origin,
      preview: config.preview,
      smtp: config.smtp,
      snapshot,
    })
  }

  // Resolve only after the receiving browser confirms this exact handoff.
  function receipt(session, nonce) {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => close(session), 12000)
      session.receipt = {
        nonce,
        finish(ok) {
          clearTimeout(timeout)
          session.receipt = null
          resolve(ok)
        },
      }
    })
  }

  async function customer(action, token, input) {
    const session = active(tokenHash(token).toString('hex'))
    const snapshot = await current(session)
    check(!session.receipt, invalid, 410)
    if (action === 'review') {
      if (!session.viewed) write(session.stream, { type: 'viewed' })
      session.viewed = true
      return { snapshot, consent, expiresAt: session.expiresAt }
    }
    check(session.viewed, 'Review the report before continuing.')
    const nonce = randomUUID()
    const received = receipt(session, nonce)
    write(session.stream, { type: action, input, nonce })
    check(await received, 'Transfer interrupted. Ask the technician for a new link.', 409)
    return action === 'sign' ? { signed: true } : { corrected: true }
  }

  function acknowledge(id, nonce) {
    const session = active(id)
    check(session.receipt && session.receipt.nonce === nonce, invalid, 410)
    session.receipt.finish(true)
    close(session, 'received')
  }

  async function emailTarget(id, token) {
    check(tokenHash(token).toString('hex') === id)
    const session = active(id)
    const snapshot = await current(session)
    check(!session.receipt)
    return { ...snapshot, expiresAt: session.expiresAt }
  }

  return { open, customer, acknowledge, emailTarget, revoke: (id) => close(active(id)) }
}
