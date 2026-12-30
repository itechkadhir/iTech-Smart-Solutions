import { createHash } from 'node:crypto'

// Hash the same fields on list reads and locked reads, regardless of SELECT order.
function version(values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

export function catalogVersion(row) {
  return version([
    row.id,
    row.name,
    row.description,
    row.active,
    row.displayOrder,
    row.classificationCode,
    row.classificationType,
    row.department,
    row.productGroup,
    ...(row.brand ? [row.brand] : []),
    row.createdAt,
    row.updatedAt,
  ])
}

export function customerVersion(row) {
  return version([
    row.serial,
    row.customer,
    row.name,
    row.type,
    row.contact,
    row.mobile,
    row.whatsapp,
    row.address,
    row.email,
    row.gst,
  ])
}

export function ticketVersion(row, products) {
  return version([
    row.id,
    row.createdAt,
    row.customer,
    row.type,
    row.name,
    row.contact,
    row.mobile,
    row.email,
    row.address,
    row.gst,
    row.department,
    row.priority,
    row.requestType,
    row.invoiceDate, row.invoiceNumber, row.amcType, row.amcNumber, row.amcExpiry,
    row.issue,
    row.date,
    row.promisedAt,
    row.approximateServiceCharge,
    row.advanceAmount,
    row.historyKey,
    row.status,
    row.feedback,
    products,
    // Keep pre-upgrade version strings valid until the first material edit.
    ...(row.approvalRevision ? [row.approvalRevision] : []),
    // Only projected screen reads include live coverage. Signed snapshots
    // retain the original content version calculated from the stored ticket.
    ...(row.amc ? [row.amc, row.coverageRevision] : []),
  ])
}

export function checkVersion(
  req,
  current,
  message = 'Record changed. Refresh the page and reopen it.',
) {
  // Older integrations do not send a version. The staff editor always sends one.
  const expected = req.get('X-Record-Version')
  if (expected !== undefined && expected !== current) {
    throw Object.assign(new Error(message), { status: 409, publicMessage: message })
  }
}

export async function transaction(db, work) {
  // A caller supplying its own transaction retains commit/rollback ownership.
  if (!db.getConnection) return work(db)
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
