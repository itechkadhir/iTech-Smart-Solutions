import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { transaction } from '../recordVersions.js'
import { reportState, signedReport } from '../reportSignatures.js'
import { snapshotOf } from './snapshot.js'
import { check, consent, digest, invalid, tokenHash } from './validation.js'
import { amcConsent } from '../../frontend/src/amcCoverage.js'

const lifetime = 48 * 60 * 60 * 1000
const expiry = deadline => new Date(Number(deadline)).toISOString().slice(0, 19).replace('T', ' ')
const changed = 'The report has changed. Reopen it before sending a link.'

async function findLink(db, id) {
  const [[link]] = await db.execute(
    'SELECT * FROM report_email_links WHERE ticketId = ?', [id])
  return link
}

async function reviewedReport(connection, id, lock) {
  const current = await reportState(connection, id, check, lock)
  const { state, ticket } = current
  check(state.report && !state.signatures?.customer, invalid, 410)
  const { snapshot, hash } = snapshotOf({ ...ticket, details: state.report })
  check(snapshot.amounts, changed, 409)
  if (state.amc && !state.signatures) check(isDeepStrictEqual(state.amc, state.report.amc), changed, 409)
  // Only a rating or the engineer's signature may change without changing the review.
  const version = digest(JSON.stringify({ ...state.report, rating: undefined })).toString('hex')
  const [[ticketRow]] = await connection.execute(
    'SELECT createdAt, approvalRevision FROM tickets WHERE id = ?', [id])
  const generation = digest(JSON.stringify(ticketRow)).toString('hex')
  return { current, snapshot, hash, version, generation }
}

function matches(link, review) {
  return link.reportVersion === review.version && link.ticketGeneration === review.generation &&
    link.reviewHash.equals(review.hash)
}

function summary(link) {
  if (link.correction) return { status: 'Correction Requested', reason: link.correction }
  if (Number(link.deadline) <= Date.now()) return { status: 'Expired' }
  return {
    status: link.viewed ? 'Viewed' : 'Email Sent', expiresAt: expiry(link.deadline),
    requestId: digest(link.tokenHash).toString('hex'),
  }
}

export async function invalidateReport(connection, id) {
  await connection.execute('DELETE FROM report_email_links WHERE ticketId = ?', [id])
}

export function reportLinks(db) {
  async function invite(id, version, snapshot, origin, send) {
    check(!origin || origin.startsWith('https://'), 'Set up the HTTPS signing address first.', 409)
    return transaction(db, async connection => {
      const review = await reviewedReport(connection, id, true)
      check(review.current.state.version === version &&
        isDeepStrictEqual(JSON.parse(JSON.stringify(review.snapshot)), snapshot), changed, 409)
      if (!origin) {
        await send(review.snapshot)
        return { notified: true }
      }
      const token = randomBytes(32).toString('base64url')
      const link = { tokenHash: tokenHash(token), deadline: Date.now() + lifetime }
      // Replace under the report lock. SMTP rejection rolls back the previous invitation.
      await invalidateReport(connection, id)
      await connection.execute(
        `INSERT INTO report_email_links
           (ticketId, tokenHash, reportVersion, ticketGeneration, reviewHash, deadline)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, link.tokenHash, review.version, review.generation, review.hash, link.deadline],
      )
      await send({ ...review.snapshot, expiresAt: expiry(link.deadline), persistent: true },
        origin + '/sign/#report.' + token)
      return summary(link)
    })
  }

  async function status(id) {
    const link = await findLink(db, id)
    if (!link) {
      const [[row]] = await db.execute(
        "SELECT JSON_EXISTS(details, '$.signatures.customer') AS signed FROM service_reports WHERE ticketId=?", [id])
      return row?.signed ? { status: 'Signed' } : {}
    }
    const review = await reviewedReport(db, id, false)
    return matches(link, review) ? summary(link) : {}
  }

  async function revoke(id, requestId) {
    return transaction(db, async connection => {
      await reportState(connection, id, check, true)
      const link = await findLink(connection, id)
      check(link && requestId && summary(link).requestId === requestId, invalid, 410)
      await invalidateReport(connection, id)
      return { status: 'Revoked' }
    })
  }

  async function customer(action, token, input) {
    const key = tokenHash(token)
    const [[match]] = await db.execute(
      'SELECT ticketId FROM report_email_links WHERE tokenHash=? AND deadline>?', [key, Date.now()])
    check(match, invalid, 410)
    const id = match.ticketId
    return transaction(db, async connection => {
      const review = await reviewedReport(connection, id, true)
      const link = await findLink(connection, id)
      check(link?.tokenHash.equals(key) && Number(link.deadline) > Date.now() &&
        !link.correction && matches(link, review), invalid, 410)
      const { current, snapshot } = review
      if (action === 'review') {
        if (!link.viewed) await connection.execute(
          'UPDATE report_email_links SET viewed=1 WHERE ticketId=?', [id])
        return { snapshot, consent: snapshot.report.amc ? amcConsent : consent,
          expiresAt: expiry(link.deadline), persistent: true }
      }
      check(link.viewed, 'Review the report first.')
      await invalidateReport(connection, id)
      if (action === 'correct') {
        // Retain the correction for staff with no usable signing credential.
        await connection.execute(
          `INSERT INTO report_email_links
             (ticketId, tokenHash, reportVersion, ticketGeneration, reviewHash, deadline, viewed, correction)
           VALUES (?, ?, ?, ?, ?, 0, 1, ?)`,
          [id, randomBytes(32), review.version, review.generation, review.hash, input.reason])
        return { corrected: true }
      }
      check(action === 'sign')
      const report = { ...current.state.report }
      if (input.rating !== undefined) report.rating = input.rating
      const details = signedReport(current, report, {
        role: 'customer', input, version: current.state.version,
        snapshot: JSON.parse(JSON.stringify(snapshot)),
      }, check)
      await connection.execute('UPDATE service_reports SET details=? WHERE ticketId=?',
        [JSON.stringify(details), id])
      return { signed: true }
    })
  }

  return { invite, customer, revoke, status }
}
