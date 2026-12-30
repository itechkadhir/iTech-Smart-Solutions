import { createHash } from 'node:crypto'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const digest = text => createHash('sha256').update(text).digest()

// Object key order can change on a retry. Product and contract line order matters.
function ordered(_, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
}

export async function reserveSubmission(connection, submission, draft, check) {
  const { id, path, registration, agreement } = submission
  check(typeof id === 'string' && uuid.test(id), 'Invalid ticket submission ID.')
  const key = id.toLowerCase()
  const requestHash = digest(JSON.stringify({ path, draft, registration }, ordered))
  const agreementHash = agreement === undefined ? null : digest(agreement)
  // A concurrent insert waits for the first transaction. A rollback frees the ID.
  try {
    await connection.execute(
      'INSERT INTO ticket_submissions (submissionId, requestHash, agreementHash) VALUES (?, ?, ?)',
      [key, requestHash, agreementHash],
    )
    return null
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error
  }
  const [[saved]] = await connection.execute(
    `SELECT s.requestHash, s.agreementHash, t.id
       FROM ticket_submissions s
       LEFT JOIN ticket_identities i ON i.ticketKey = s.ticketKey
       LEFT JOIN tickets t ON t.id = i.ticketId AND t.archivedAt IS NULL
      WHERE s.submissionId = ?`, [key],
  )
  // The signing stream clears the single-use proof when consumed. A retry may
  // omit it, but cannot attach a new proof or change the original request.
  check(saved?.requestHash.equals(requestHash) &&
    (!agreementHash || saved.agreementHash?.equals(agreementHash)),
    'This draft was already saved with different details. Check Ticket History before creating another ticket.', 409)
  check(saved.id, 'This ticket was already saved and is no longer active. Check Ticket History.', 409)
  return { id: saved.id }
}

export async function linkSubmission(connection, submission, ticketId) {
  const [result] = await connection.execute(
    `UPDATE ticket_submissions s JOIN ticket_identities i ON i.ticketId = ?
        SET s.ticketKey = i.ticketKey WHERE s.submissionId = ? AND s.ticketKey IS NULL`,
    [ticketId, submission.id.toLowerCase()],
  )
  if (result.affectedRows !== 1) throw Error('Missing ticket submission link')
}
