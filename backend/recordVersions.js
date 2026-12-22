import { createHash } from 'node:crypto'

function version(...fields) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

// Only staff holding the original random approval can reconcile an interrupted POST.
export function creationKey(agreement) {
  return createHash('sha256').update(agreement).digest()
}

export function ticketVersion(row) {
  return row.editVersion || version(row.id, row.createdAt).slice(0, 32)
}

export function customerVersion(row) {
  return version(row.serial, row.customer, row.type, row.name, row.contact, row.mobile,
    row.email, row.gst, row.address)
}

export function customerHistoryPage(page) {
  for (const row of page.rows) row.editVersion = customerVersion(row)
  return page
}

// Pre-migration records have no creation key. Every new signed job has one.
export function generation(row) {
  return version(row.id, row.createdAt, row.creationKey)
}

export async function reportState(connection, id, lock = false) {
  const [[row]] = await connection.execute(
    `SELECT t.id, t.createdAt, t.product, t.brand, t.model, s.creationKey,
            t.name, t.contact, t.mobile, t.email, t.address, t.issue, t.advanceAmount,
            r.details, r.updatedAt
     FROM tickets t
     LEFT JOIN ticket_signatures s ON s.ticketId = t.id
     LEFT JOIN service_reports r ON r.ticketId = t.id
     WHERE t.id = ?${lock ? ' FOR UPDATE' : ''}`,
    [id],
  )
  if (!row) return null
  const details = typeof row.details === 'string' ? JSON.parse(row.details) : row.details
  return {
    ticket: row,
    details,
    version: version(generation(row), row.updatedAt, details),
  }
}

export async function transaction(db, work) {
  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    const result = await work(connection)
    await connection.commit()
    return result
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}
