import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { check, consent, digest, invalid, tokenHash } from './validation.js'
import { generation, reportState, ticketVersion, transaction } from '../recordVersions.js'
import { reviewedReport, signedReport } from './snapshot.js'
import { storeReport } from '../serviceReports.js'
import { approveSavedTicket, checkSavedTicket, prepareSavedTicket } from './savedTicket.js'
import { consumeLink, findLink, forgetLink, markViewed, rememberLink, reviewHash } from './approvalLinks.js'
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
  let creating = 0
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
    clearTimeout(session.handoff)
    if (session.stream && !session.stream.destroyed && !session.stream.writableEnded) {
      write(session.stream, { type: reason, input })
      session.stream.end()
    }
  }

  // A sent link belongs to the server. Release the HTTP response
  // completely when staff leave, retaining only the time-limited approval.
  function disconnected(session, stream) {
    if (sessions.get(session.id) !== session || session.stream !== stream) return
    if (!session.emailed && !session.resumeHash) {
      if (!session.savedTicket) return close(session)
      // The browser can close before its keepalive email POST reaches us.
      session.handoff = setTimeout(() => close(session), 60000)
      session.handoff.unref()
    }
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
      session && session.deadline > Date.now() &&
        (session.emailed || session.resumeHash || session.handoff || !session.stream.destroyed),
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
    // Supersede only the report link. Ticket approval has its own lifetime.
    await db.execute('DELETE FROM report_email_links WHERE ticketId = ?', [snapshot.ticket.id])
    if (stream.destroyed) return
    const previous = byTicket.get(snapshot.ticket.id)
    if (previous) close(previous, 'replaced')
    clearCorrection('report:' + snapshot.ticket.id)
    begin({ ticketId: snapshot.ticket.id, hash, created, version, durable: true }, stream, snapshot)
  }

  function agreementOrigin() {
    return config.preview ? config.agreementOrigin?.() : config.origin
  }

  function ticketSummary(draft, values, lines, existing) {
    const { name, contact, requestType, serviceCategory, issue } = values
    return {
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
  }

  async function openAgreement(draft, values, lines, stream, options) {
    const { recipient, device, existing, resumable, savedTicket, durable } = options
    if (stream.destroyed) return
    // Optional amount fields omitted by older clients are stored as SQL NULL.
    const summary = ticketSummary(draft, durable
      ? { approximateServiceCharge: null, advanceAmount: null, ...values }
      : values, lines, existing)
    const origin = device ? null : agreementOrigin()
    if (existing) {
      // A replacement (including Sign on Device) invalidates a previous
      // email even if its issuing process is no longer running.
      if (!savedTicket) await db.execute('DELETE FROM ticket_email_links WHERE ticketId = ?', [existing.id])
      if (stream.destroyed) return
      clearCorrection('ticket:' + existing.id)
      const previous = pendingTickets.get(existing.id)
      if (previous) close(previous, 'replaced')
    }
    const hash = existing ? null : digest(JSON.stringify([draft, lines]))
    // Only staff receive the reconnect key. It never appears in the emailed URL.
    const resume = resumable && origin && recipient && !existing && !device
      ? randomBytes(32).toString('base64url')
      : undefined
    begin({ summary, recipient, origin, device, hash, existing, savedTicket, durable }, stream, undefined, resume)
  }

  // Called synchronously inside the insert transaction after resolving current
  // catalog names. Only the staff stream receives the single-use creation proof.
  function reserveAgreement(proof, draft, lines) {
    const session = approvals.get(digest(proof).toString('hex'))
    if (!session || session.reserved || session.deadline <= Date.now() ||
        (!session.resumeHash && session.stream.destroyed)) {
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

  function attach(session, stream) {
    const previous = session.stream
    session.stream = stream
    clearTimeout(session.expiry)
    clearInterval(session.keepAlive)
    previous?.end()
    stream.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
    stream.once('close', () => disconnected(session, stream))
    session.keepAlive = setInterval(() => {
      if (Date.now() >= session.deadline) close(session, 'expired')
      else stream.write('\n')
    }, 15000)
  }

  function resumeAgreement(id, resume, stream) {
    const session = active(id)
    check(session.resumeHash && !session.reserved &&
      timingSafeEqual(session.resumeHash, tokenHash(resume)), invalid, 410)
    if (stream.destroyed) return
    attach(session, stream)
    if (session.approval) return issueApproval(session)
    if (session.correction) return sendCorrection(session)
    // Do not replay 'ready': that event sends the email.
    if (session.viewed) write(stream, { type: 'viewed' })
    else stream.write('\n')
  }

  function checkCapacity() {
    check(sessions.size + creating < 500, 'Too many open signing requests. Try again later.', 503)
  }

  // Reserve capacity across the ticket transaction so a concurrent request
  // cannot take the last slot after the new job has been committed.
  function reserveSlot() {
    checkCapacity()
    creating++
    return () => { creating-- }
  }

  function begin(metadata, stream, snapshot, resume) {
    checkCapacity()
    const token = randomBytes(32).toString('base64url')
    const id = tokenHash(token).toString('hex')
    const deadline = Date.now() + config.hours * 3600000
    const expiresAt = new Date(deadline).toISOString().replace('T', ' ').slice(0, 19)
    const session = {
      id,
      ...metadata,
      resumeHash: resume && tokenHash(resume),
      deadline,
      expiresAt,
    }
    sessions.set(id, session)
    if (session.ticketId) byTicket.set(session.ticketId, session)
    if (session.existing) pendingTickets.set(session.existing.id, session)
    attach(session, stream)
    if (session.device) {
      // The staff dialog receives the same review without issuing a customer link.
      return write(stream, { type: 'ready', id, review: ticketReview(session) })
    }
    write(stream, {
      type: 'ready',
      id,
      token,
      resume,
      savedTicket: session.savedTicket,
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

  async function restoredLink(id) {
    const { reviewHash: expected, deadline, viewed, report, ...target } = await findLink(db, id)
    const origin = agreementOrigin()
    check(origin, invalid, 410)
    const expiresAt = new Date(deadline).toISOString().replace('T', ' ').slice(0, 19)
    const restored = { id, origin, deadline, expiresAt, viewed, emailed: true, durable: true }
    if (report) {
      const review = await readReport(db, target.id)
      check(review.version === target.version && review.created === target.generation &&
        expected.equals(reviewHash(origin, review.hash.toString('hex'), consent)), invalid, 410)
      return { ...restored, ticketId: target.id, ...review }
    }
    const { values, lines } = await prepareSavedTicket(db, target, true)
    const summary = ticketSummary(values, values, lines, target)
    check(expected.equals(reviewHash(origin, summary, savedConsent)), invalid, 410)
    return { ...restored, existing: target, summary }
  }

  async function customer(action, token, input, publicListener = false) {
    const id = tokenHash(token).toString('hex')
    const session = sessions.has(id) ? active(id) : await restoredLink(id)
    check(!session.device, invalid, 410)
    if (publicListener) {
      // A local report stays private until staff request an email for this token.
      check(session.origin && session.origin === agreementOrigin(), invalid, 410)
    }
    if (session.existing && sessions.get(id) === session) {
      await checkSavedTicket(db, session.existing)
      active(session.id)
    }
    const snapshot = session.summary ? null : session.snapshot ?? await current(session)
    check(!session.receipt && !session.approval && !session.correction && !session.saving, invalid, 410)
    if (action === 'review') {
      if (session.durable && session.emailed) await markViewed(db, id, session.ticketId)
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
        () => session.durable ? session.deadline > Date.now() : active(session.id) === session,
        session.durable ? session.id : undefined)
      close(session, 'saved')
      return { signed: true }
    } finally {
      session.saving = false
    }
  }

  async function submit(session, action, input) {
    check(!session.summary || input.rating === undefined, 'Ratings are for service reports only.')
    // An unsaved draft can outlive a suspended browser's HTTP connection.
    // Keep the decision in memory only. Ticket creation still checks the reviewed draft.
    if (session.resumeHash) {
      if (action === 'correct') {
        session.correction = input
        sendCorrection(session)
        return { corrected: true }
      }
      session.signature = ticketSignature(session, input)
      issueApproval(session)
      return { signed: true }
    }
    if (session.emailed && action === 'correct') {
      if (session.durable) {
        await consumeLink(db, session.id, session.ticketId ?? session.existing.id, Boolean(session.ticketId))
      }
      return requestCorrection(session, input)
    }
    if (session.emailed && session.existing) return submitEmailedApproval(session, input)
    // A restored report has no staff stream or receipt to acknowledge.
    // Use the same locked save and consume the email in that transaction.
    if (session.snapshot) {
      await saveSignature(session, { input }, session.version)
      return { signed: true }
    }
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
      if (session.emailed) await consumeLink(connection, session.id, session.ticketId, true)
      if (!session.snapshot) check(active(session.id).receipt === pending, invalid, 410)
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
    issueApproval(session)
  }

  function sendCorrection(session) {
    write(session.stream, { type: 'correction', input: session.correction })
    session.stream?.end()
  }

  function issueApproval(session) {
    // Reissue on reconnect without keeping a plaintext creation proof.
    if (session.approval) approvals.delete(session.approval)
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
    clearTimeout(session.handoff)
    session.handoff = null
    session.emailed = true
    if (session.durable) {
      try {
        const origin = session.ticketId ? agreementOrigin() : session.origin
        check(origin, invalid, 410)
        await rememberLink(db, session, origin, session.ticketId ? consent : savedConsent)
        if (sessions.get(id) !== session) {
          await forgetLink(db, id, session.ticketId)
          check(false, invalid, 410)
        }
      } catch (error) {
        session.emailed = false
        if (!session.stream) close(session)
        throw Object.assign(error, { rejected: true })
      }
    }
    try {
      await send()
    } catch (error) {
      if (error.rejected) {
        session.emailed = false
        if (!session.stream) close(session)
        if (session.durable) await forgetLink(db, id, session.ticketId)
      }
      throw error
    }
  }

  async function agreementTarget(id, token) {
    check(tokenHash(token).toString('hex') === id)
    const session = active(id)
    check(!session.device && session.summary && session.origin === agreementOrigin() &&
      !session.receipt && !session.approval && !session.correction, invalid, 410)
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
    open, openAgreement, resumeAgreement, reserveAgreement, agreementOrigin, agreementTarget, reserveSlot,
    customer, submitDevice, acknowledge, emailTarget, publishReport, deliverLink,
    savedCorrection, reportCorrection,
    async revoke(id) {
      const session = sessions.get(id)
      if (!session || session.durable) {
        check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id), invalid, 410)
        const removed = await forgetLink(db, id, session?.ticketId) ||
          (!session && await forgetLink(db, id, true))
        if (!session) return check(removed, invalid, 410)
      }
      close(active(id))
    },
    shutdown() {
      for (const id of corrections.keys()) clearCorrection(id)
      for (const session of sessions.values()) close(session, 'restart')
    },
  }
}
