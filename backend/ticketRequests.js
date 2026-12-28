import { amcTypes } from '../shared/recordOptions.mjs'

export function financialYear() {
  const india = new Date(Date.now() + 330 * 60000)
  return india.getUTCFullYear() - (india.getUTCMonth() < 3 ? 1 : 0)
}

// The preview never reserves a number. Only a successful insert consumes it.
export async function nextTicketPrefix(db, reserve = false) {
  const year = financialYear()
  if (reserve) {
    await db.execute(
      'INSERT INTO ticket_sequences VALUES (?, 1) ON DUPLICATE KEY UPDATE lastNumber = lastNumber + 1',
      [year],
    )
  }
  const [[row]] = await db.execute('SELECT lastNumber FROM ticket_sequences WHERE yearStart = ?', [year])
  const sequence = Number(row?.lastNumber ?? 0) + (reserve ? 0 : 1)
  return 'iTSS' + year + '-' + (year + 1) + '/' + String(sequence).padStart(4, '0')
}

export function requestExtras(data, type, check, read, previous) {
  function date(field) {
    const value = read(data, field, 10)
    if (!value) return null
    check(/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value), 'Enter a valid date.')
    return value
  }
  const extras = {}
  if (type !== 'Warranty' || data.invoiceNumber !== undefined)
    extras.invoiceNumber = type === 'Warranty' ? read(data, 'invoiceNumber', 100) || null : null
  if (type !== 'Warranty' || data.invoiceDate !== undefined)
    extras.invoiceDate = type === 'Warranty' ? date('invoiceDate') : null
  if (type !== 'AMC') return { ...extras, amcType: null, amcNumber: null, amcExpiry: null }
  // Older AMC tickets have no type. An unchecked radio group omits the field,
  // while a round-tripped API record sends null. Neither should reclassify a ticket.
  if (data.amcType === undefined || (previous && data.amcType === null)) {
    if (previous?.requestType === 'AMC' && !previous.amcType) {
      if (data.amcNumber !== undefined) extras.amcNumber = read(data, 'amcNumber', 100) || null
      if (data.amcExpiry !== undefined) extras.amcExpiry = date('amcExpiry')
    }
    return extras
  }
  const amcType = read(data, 'amcType')
  const amcNumber = read(data, 'amcNumber', 100)
  check(amcTypes.includes(amcType), 'Choose an AMC type.')
  check(amcType === 'New AMC' || amcNumber, 'Enter an AMC number.')
  return { ...extras, amcType, amcNumber: amcNumber || null, amcExpiry: date('amcExpiry') }
}
