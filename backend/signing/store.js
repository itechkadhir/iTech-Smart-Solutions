import { randomBytes, randomUUID } from 'node:crypto'
import { check, consent, digest, invalid, tokenHash } from './validation.js'
import { generation, reportState, transaction } from '../recordVersions.js'
import { reviewedReport, signedReport } from './snapshot.js'
import { storeReport } from '../serviceReports.js'
import { serviceTerms } from '../../shared/reports/serviceTerms.mjs'

function write(stream, event) {
  stream.write(JSON.stringify(event) + '\n')
}

async function readReport(db, id) {
  const state = await reportState(db, id)
  check(state?.details && !state.details.signed, invalid, 410)
  const review = await reviewedReport(db, state.ticket, state.details)
  return { ...review, created: generation(state.ticket) }
}

const ticketConsent = {
  version: 2,
  text: 'I have reviewed this request and agree to the Service Terms and Conditions. ' +
    'I agree that iTech may create this ticket and save my signature with it for staff to view.',
}

export function liveTransfers(db, config) {
  const sessions = new Map()
  const byTicket = new Map()
  const approvals = new Map()
  // Short-lived receipts contain only opaque IDs and the resulting record version.
  const acknowledged = new Map()

  function close(session, reason = 'closed') {
    if (sessions.get(session.id) !== session) return
    sessions.delete(session.id)
    if (session.ticketId) byTicket.delete(session.ticketId)
    if (session.approval) approvals.delete(session.approval)
    session.signature = null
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
    begin({ ticketId: snapshot.ticket.id, hash, created }, stream, snapshot)
  }

  function agreementOrigin() {
    return config.preview ? config.agreementOrigin?.() : config.origin
  }

  function openAgreement(draft, values, lines, stream, recipient, device = false) {
    if (stream.destroyed) return
    const { name, contact, requestType, serviceCategory, issue } = values
    const summary = {
      name, contact, requestType, serviceCategory, issue,
      terms: serviceTerms,
      promisedAt: draft.promisedAt || null,
      approximateServiceCharge: values.approximateServiceCharge,
      advanceAmount: values.advanceAmount,
      products: lines.map(({ product, brand, model, quantity, problem }) => ({
        product, brand, model, quantity, problem,
      })),
    }
    const origin = device ? null : agreementOrigin()
    begin({ summary, recipient, origin, device, hash: digest(JSON.stringify([draft, lines])) }, stream)
  }

  // Called synchronously inside the insert transaction after resolving current
  // catalog names. Only the staff stream receives the single-use creation proof.
  function reserveAgreement(proof, draft, lines) {
    const session = approvals.get(digest(proof).toString('hex'))
    if (!session || session.reserved || session.deadline <= Date.now() || session.stream.destroyed) {
      return false
    }
    if (!session.hash.equals(digest(JSON.stringify([draft, lines])))) {
      close(session, 'changed')
      return false
    }
    session.reserved = true
    return {
      ...session.signature,
      finish(outcome) {
        if (outcome === 'rolled-back') session.reserved = false
        else close(session, outcome === 'committed' ? 'used' : 'closed')
      },
    }
  }

  function begin(metadata, stream, snapshot) {
    check(sessions.size < 500, 'Too many open signing requests. Try again later.', 503)
    const token = randomBytes(32).toString('base64url')
    const id = tokenHash(token).toString('hex')
    const deadline = Date.now() + config.hours * 3600000
    const expiresAt = new Date(deadline).toISOString().replace('T', ' ').slice(0, 19)
    const session = {
      id,
      ...metadata,
      stream,
      deadline,
      expiresAt,
    }
    sessions.set(id, session)
    if (session.ticketId) byTicket.set(session.ticketId, session)
    stream.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
    stream.once('close', () => close(session))
    session.keepAlive = setInterval(() => {
      if (Date.now() >= deadline) close(session, 'expired')
      else stream.write('\n')
    }, 15000)
    if (session.device) {
      // The staff dialog receives the same review without issuing a customer link.
      return write(stream, { type: 'ready', id, review: ticketReview(session) })
    }
    write(stream, {
      type: 'ready',
      id,
      token,
      expiresAt,
      origin: session.origin || config.origin,
      preview: session.summary ? !session.origin : config.preview,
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

  function ticketReview(session) {
    return { summary: session.summary, consent: ticketConsent.text, expiresAt: session.expiresAt }
  }

  function submitDevice(id, action, input) {
    const session = active(id)
    check(session.device && !session.receipt && !session.approval, invalid, 410)
    return submit(session, action, input)
  }

  async function customer(action, token, input, publicListener = false) {
    const session = active(tokenHash(token).toString('hex'))
    check(!session.device, invalid, 410)
    if (publicListener) {
      // A local report stays private until staff request an email for this token.
      check(session.origin && session.origin === agreementOrigin(), invalid, 410)
    }
    const snapshot = session.summary ? null : await current(session)
    check(!session.receipt && !session.approval, invalid, 410)
    if (action === 'review') {
      if (!session.viewed) write(session.stream, { type: 'viewed' })
      session.viewed = true
      if (session.summary) return ticketReview(session)
      return { snapshot, consent, expiresAt: session.expiresAt }
    }
    check(session.viewed, session.summary ? 'Review the ticket first.' : 'Review the report before continuing.')
    return submit(session, action, input)
  }

  async function submit(session, action, input) {
    check(!session.summary || input.rating === undefined, 'Ratings are for service reports only.')
    const nonce = randomUUID()
    const received = receipt(session, nonce)
    if (!session.summary && action === 'sign') session.receipt.input = input
    if (session.summary && action === 'sign') {
      const originalSummary = JSON.stringify(session.summary)
      session.signature = {
        strokes: input.strokes,
        signedAt: new Date().toISOString().slice(0, 23).replace('T', ' '),
        consentVersion: ticketConsent.version,
        originalSummary,
        summaryHash: digest(originalSummary),
      }
      session.receipt.agreed = true
      write(session.stream, { type: 'agreement', nonce })
    } else {
      write(session.stream, { type: action, input, nonce })
    }
    check(await received, 'Transfer interrupted. Ask the technician for a new link.', 409)
    return action === 'sign' ? { signed: true } : { corrected: true }
  }

  async function saveSignature(session, pending, version) {
    const changed = 'Report changed. Reopen the report before requesting a new signature.'
    const result = await transaction(db, async connection => {
      const state = await reportState(connection, session.ticketId, true)
      check(state?.details && !state.details.signed && state.version === version, changed, 409)
      const review = await reviewedReport(connection, state.ticket, state.details)
      check(review.hash.equals(session.hash) && generation(state.ticket) === session.created, changed, 409)
      const signed = signedReport(state.details, review, pending.input)
      await storeReport(connection, session.ticketId, signed)
      const updated = await reportState(connection, session.ticketId, true)
      // A revoke, disconnect or timeout while waiting on the row lock rolls back.
      check(active(session.id).receipt === pending, invalid, 410)
      return updated.version
    })
    if (session.receipt === pending) {
      pending.finish(true)
      close(session, 'received')
    }
    return result
  }

  function acknowledge(id, nonce, version) {
    const now = Date.now()
    for (const [key, record] of acknowledged) {
      if (record.until > now) break
      acknowledged.delete(key)
    }
    const previous = acknowledged.get(id)
    if (previous && previous.nonce === nonce) return previous.result
    const session = active(id)
    check(session.receipt && session.receipt.nonce === nonce, invalid, 410)
    if (session.receipt.input) {
      check(typeof version === 'string' && version.length === 64, 'Refresh the report and request a new signature.', 409)
      const result = saveSignature(session, session.receipt, version).catch(error => {
        acknowledged.delete(id)
        close(session)
        throw error
      })
      if (acknowledged.size >= 1000) acknowledged.delete(acknowledged.keys().next().value)
      acknowledged.set(id, { nonce, result, until: now + 60000 })
      return result
    }
    const agreed = session.receipt.agreed
    session.receipt.finish(true)
    if (!agreed) return close(session, 'received')
    const proof = randomBytes(32).toString('base64url')
    session.approval = digest(proof).toString('hex')
    approvals.set(session.approval, session)
    write(session.stream, { type: 'approved', proof })
  }

  function agreementTarget(id, token) {
    check(tokenHash(token).toString('hex') === id)
    const session = active(id)
    check(!session.device && session.summary && session.origin === agreementOrigin() && !session.receipt && !session.approval, invalid, 410)
    const { name, contact } = session.summary
    return {
      agreement: { name, contact, recipient: session.recipient },
      expiresAt: session.expiresAt,
    }
  }

  function publishReport(id, origin) {
    const session = active(id)
    check(session.ticketId && origin === agreementOrigin() && origin.startsWith('https://'), invalid, 410)
    session.origin = origin
  }

  async function emailTarget(id, token) {
    check(tokenHash(token).toString('hex') === id)
    const session = active(id)
    check(!session.summary)
    const snapshot = await current(session)
    check(!session.receipt)
    return { ...snapshot, expiresAt: session.expiresAt }
  }

  return {
    open, openAgreement, reserveAgreement, agreementOrigin, agreementTarget,
    customer, submitDevice, acknowledge, emailTarget, publishReport,
    revoke: (id) => close(active(id)),
    shutdown() {
      for (const session of sessions.values()) close(session, 'restart')
    },
  }
}
