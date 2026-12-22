import { randomBytes, randomUUID } from 'node:crypto'
import { check, consent, digest, invalid, tokenHash } from './validation.js'
import { generation, reportState, ticketVersion, transaction } from '../recordVersions.js'
import { reviewedReport, signedReport } from './snapshot.js'
import { storeReport } from '../serviceReports.js'
import { approveSavedTicket, checkSavedTicket, prepareSavedTicket } from './savedTicket.js'
import { serviceTerms } from '../../shared/reports/serviceTerms.mjs'

function write(stream, event) {
  if (stream && !stream.destroyed && !stream.writableEnded) {
    stream.write(JSON.stringify(event) + '\n')
  }
}

async function readReport(db, id) {
  const state = await reportState(db, id)
  check(state?.details && !state.details.signed, invalid, 410)
  const review = await reviewedReport(db, state.ticket, state.details)
  return { ...review, created: generation(state.ticket), version: state.version }
}

const ticketConsent = {
  version: 2,
  text: 'I have reviewed this request and agree to the Service Terms and Conditions. ' +
    'I agree that iTech may create this ticket and save my signature with it for staff to view.',
}

const savedConsent = {
  version: 3,
  text: 'I have reviewed and approve this ticket and agree to the Service Terms and Conditions. ' +
    'I agree that iTech may save my signature with this ticket for staff to view.',
}

export function liveTransfers(db, config) {
  const sessions = new Map()
  const byTicket = new Map()
  const approvals = new Map()
  const pendingTickets = new Map()
  const corrections = new Map()
  // Short-lived receipts contain only opaque IDs and the resulting record version.
  const acknowledged = new Map()

  function close(session, reason = 'closed', input) {
    if (sessions.get(session.id) !== session) return
    sessions.delete(session.id)
    if (session.ticketId) byTicket.delete(session.ticketId)
    if (session.existing) pendingTickets.delete(session.existing.id)
    if (session.approval) approvals.delete(session.approval)
    session.signature = null
    clearInterval(session.keepAlive)
    session.receipt?.finish(false)
    clearTimeout(session.expiry)
    if (session.stream && !session.stream.destroyed && !session.stream.writableEnded) {
      write(session.stream, { type: reason, input })
      session.stream.end()
    }
  }

  // A sent link belongs to the server. Release the HTTP response
  // completely when staff leave, retaining only the time-limited approval.
  function disconnected(session) {
    if (sessions.get(session.id) !== session) return
    if (!session.emailed) return close(session)
    clearInterval(session.keepAlive)
    session.keepAlive = null
    session.stream = null
    expireAt(session, () => close(session, 'expired'))
  }

  function expireAt(entry, remove) {
    const remaining = entry.deadline - Date.now()
    if (remaining <= 0) return remove()
    // Configured lifetimes can exceed the maximum delay of a Node timer.
    entry.expiry = setTimeout(() => expireAt(entry, remove), Math.min(remaining, 2 ** 31 - 1))
    entry.expiry.unref()
  }

  function clearCorrection(id) {
    clearTimeout(corrections.get(id)?.expiry)
    corrections.delete(id)
  }

  function active(id) {
    const session = sessions.get(id)
    check(
      session && session.deadline > Date.now() && (session.emailed || !session.stream.destroyed),
      invalid,
      410,
    )
    return session
  }

  async function current(session) {
    const { snapshot, hash, created, version } = await readReport(db, session.ticketId)
    active(session.id)
    if (!hash.equals(session.hash) || created !== session.created || version !== session.version) {
      close(session, 'changed')
      check(false, invalid, 410)
    }
    return snapshot
  }

  async function open(ticketId, stream) {
    const { snapshot, hash, created, version } = await readReport(db, ticketId)
    if (stream.destroyed) return
    const previous = byTicket.get(snapshot.ticket.id)
    if (previous) close(previous, 'replaced')
    clearCorrection('report:' + snapshot.ticket.id)
    begin({ ticketId: snapshot.ticket.id, hash, created, version }, stream, snapshot)
  }

  function agreementOrigin() {
    return config.preview ? config.agreementOrigin?.() : config.origin
  }

  function openAgreement(draft, values, lines, stream, recipient, device = false, existing) {
    if (stream.destroyed) return
    const { name, contact, requestType, serviceCategory, issue } = values
    const summary = {
      ...(existing && { ticketId: values.id }),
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
    if (existing) {
      clearCorrection('ticket:' + existing.id)
      const previous = pendingTickets.get(existing.id)
      if (previous) close(previous, 'replaced')
    }
    const hash = existing ? null : digest(JSON.stringify([draft, lines]))
    begin({ summary, recipient, origin, device, hash, existing }, stream)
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
    if (session.existing) pendingTickets.set(session.existing.id, session)
    stream.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
    stream.once('close', () => disconnected(session))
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

  // Keep a single receipt for each submission, including retries from an open staff view.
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
    const consent = session.existing ? savedConsent : ticketConsent
    return { summary: session.summary, consent: consent.text, expiresAt: session.expiresAt }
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
    if (session.existing) {
      await checkSavedTicket(db, session.existing)
      active(session.id)
    }
    const snapshot = session.summary ? null : await current(session)
    check(!session.receipt && !session.approval && !session.saving, invalid, 410)
    if (action === 'review') {
      if (!session.viewed) write(session.stream, { type: 'viewed' })
      session.viewed = true
      if (session.summary) return ticketReview(session)
      return { snapshot, consent, expiresAt: session.expiresAt }
    }
    check(session.viewed, session.summary ? 'Review the ticket first.' : 'Review the report before continuing.')
    return submit(session, action, input)
  }

  function ticketSignature(session, input) {
    const originalSummary = JSON.stringify(session.summary)
    return {
      strokes: input.strokes,
      signedAt: new Date().toISOString().slice(0, 23).replace('T', ' '),
      consentVersion: session.existing ? savedConsent.version : ticketConsent.version,
      originalSummary,
      summaryHash: digest(originalSummary),
    }
  }

  function savedCorrection(row) {
    const entry = corrections.get('ticket:' + row.id)
    if (entry && entry.deadline > Date.now() && entry.target.generation === row.generation &&
        entry.target.version === ticketVersion(row)) return entry.reason
  }

  async function reportCorrection(state) {
    const entry = corrections.get('report:' + state.ticket.id)
    if (!entry || entry.deadline <= Date.now() || entry.version !== state.version ||
        !state.details || state.details.signed) return
    const review = await reviewedReport(db, state.ticket, state.details)
    if (entry.hash.equals(review.hash)) return entry.reason
  }

  function requestCorrection(session, input) {
    // Show the notice only for the reviewed version and never write it into the report.
    if (corrections.size >= 500) clearCorrection(corrections.keys().next().value)
    const key = session.ticketId ? 'report:' + session.ticketId : 'ticket:' + session.existing.id
    const entry = {
      target: session.existing, version: session.version, hash: session.hash,
      deadline: session.deadline, reason: input.reason,
    }
    corrections.set(key, entry)
    expireAt(entry, () => clearCorrection(key))
    close(session, 'correction', input)
    return { corrected: true }
  }

  async function submitEmailedApproval(session, input) {
    session.saving = true
    try {
      await approveSavedTicket(db, session.existing, ticketSignature(session, input),
        () => active(session.id) === session)
      close(session, 'saved')
      return { signed: true }
    } finally {
      session.saving = false
    }
  }

  async function submit(session, action, input) {
    check(!session.summary || input.rating === undefined, 'Ratings are for service reports only.')
    if (session.emailed && action === 'correct') return requestCorrection(session, input)
    if (session.emailed && session.existing) return submitEmailedApproval(session, input)
    const nonce = randomUUID()
    const received = receipt(session, nonce)
    if (!session.summary && action === 'sign') session.receipt.input = input
    if (session.summary && action === 'sign') {
      session.signature = ticketSignature(session, input)
      session.receipt.agreed = true
      write(session.stream, { type: 'agreement', nonce })
    } else {
      write(session.stream, { type: action, input, nonce })
    }
    // An emailed report can be signed with no staff browser connected.
    // An open window can still acknowledge the same receipt and reload the committed copy.
    if (session.ticketId && session.emailed) await acknowledge(session.id, nonce, session.version)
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
      // Revocation or expiry while waiting on the row lock must roll back the save.
      check(active(session.id).receipt === pending, invalid, 410)
      return updated.version
    })
    if (session.receipt === pending) {
      pending.finish(true)
      close(session, 'received')
    }
    return result
  }

  async function saveApproval(session, pending) {
    await approveSavedTicket(db, session.existing, session.signature,
      () => active(session.id).receipt === pending)
    if (session.receipt === pending) {
      pending.finish(true)
      close(session, 'received')
    }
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
    if (session.receipt.input || (session.existing && session.receipt.agreed)) {
      if (session.receipt.input) {
        check(typeof version === 'string' && version.length === 64, 'Refresh the report and request a new signature.', 409)
      }
      const save = session.existing ? saveApproval : saveSignature
      const result = save(session, session.receipt, version).catch(error => {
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

  async function deliverLink(id, send) {
    const session = active(id)
    if ((!session.existing && !session.ticketId) || session.emailed) return send()
    check(!session.receipt && !session.device, invalid, 410)
    // The view can close before SMTP confirms acceptance. Keep an uncertain
    // delivery usable, but never retain a definitively rejected first send.
    session.emailed = true
    try {
      await send()
    } catch (error) {
      if (error.rejected) {
        session.emailed = false
        if (!session.stream) close(session)
      }
      throw error
    }
  }

  async function agreementTarget(id, token) {
    check(tokenHash(token).toString('hex') === id)
    const session = active(id)
    check(!session.device && session.summary && session.origin === agreementOrigin() && !session.receipt && !session.approval, invalid, 410)
    if (session.existing) {
      await checkSavedTicket(db, session.existing)
      active(id)
      check(!session.receipt && !session.saving, invalid, 410)
    }
    const { name, contact } = session.summary
    return {
      agreement: { name, contact, recipient: session.recipient, existing: Boolean(session.existing) },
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
    prepareSavedAgreement: target => prepareSavedTicket(db, target),
    open, openAgreement, reserveAgreement, agreementOrigin, agreementTarget,
    customer, submitDevice, acknowledge, emailTarget, publishReport, deliverLink,
    savedCorrection, reportCorrection,
    revoke: (id) => close(active(id)),
    shutdown() {
      for (const id of corrections.keys()) clearCorrection(id)
      for (const session of sessions.values()) close(session, 'restart')
    },
  }
}
