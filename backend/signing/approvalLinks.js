import { check, digest, invalid } from './validation.js'

// Bind an emailed link to the exact saved record, customer-visible content,
// consent and signing site. Neither the URL nor a copy of customer data is stored.
export function reviewHash(origin, summary, consent) {
  return digest(JSON.stringify([origin, summary, consent]))
}

// The two link types can coexist for the same ticket. Only server-owned
// constants are used as SQL identifiers.
function linkTable(report) {
  return report ? 'report_email_links' : 'ticket_email_links'
}

export async function rememberLink(db, session, origin, consent) {
  const { id, existing, ticketId, deadline, summary, hash } = session
  const table = linkTable(ticketId)
  const versionColumn = ticketId ? 'reportVersion' : 'ticketVersion'
  const target = ticketId
    ? { id: ticketId, version: session.version, generation: session.created }
    : existing
  const fingerprint = reviewHash(origin, ticketId ? hash.toString('hex') : summary, consent)
  await db.execute(`DELETE FROM ${table} WHERE deadline <= ? LIMIT 100`, [Date.now()])
  await db.execute(
    `INSERT INTO ${table}
       (ticketId, tokenHash, ${versionColumn}, ticketGeneration, reviewHash, deadline, viewed)
     VALUES (?, UNHEX(?), ?, ?, ?, ?, ?)`,
    [target.id, id, target.version, target.generation, fingerprint, deadline, Boolean(session.viewed)],
  )
}

export async function findLink(db, id) {
  const now = Date.now()
  const [rows] = await db.execute(
    `SELECT ticketId AS id, ticketVersion AS version, ticketGeneration AS generation, reviewHash, deadline, viewed, 0 AS report
       FROM ticket_email_links WHERE tokenHash = UNHEX(?) AND deadline > ?
     UNION ALL
     SELECT ticketId, reportVersion, ticketGeneration, reviewHash, deadline, viewed, 1
       FROM report_email_links WHERE tokenHash = UNHEX(?) AND deadline > ?`,
    [id, now, id, now],
  )
  check(rows.length === 1, invalid, 410)
  return rows[0]
}

export async function markViewed(db, id, report) {
  const [result] = await db.execute(
    `UPDATE ${linkTable(report)} SET viewed = TRUE WHERE tokenHash = UNHEX(?) AND deadline > ?`,
    [id, Date.now()],
  )
  check(result.affectedRows === 1, invalid, 410)
}

export async function forgetLink(db, id, report) {
  const [result] = await db.execute(`DELETE FROM ${linkTable(report)} WHERE tokenHash = UNHEX(?)`, [id])
  return result.affectedRows === 1
}

export async function consumeLink(db, id, ticketId, report = false) {
  const [result] = await db.execute(
    `DELETE FROM ${linkTable(report)}
      WHERE ticketId = ? AND tokenHash = UNHEX(?) AND viewed = TRUE AND deadline > ?`,
    [ticketId, id, Date.now()],
  )
  check(result.affectedRows === 1, invalid, 410)
}
