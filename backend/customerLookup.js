import { randomBytes } from 'node:crypto'

const directoryLock = "CONCAT('itech.customers:', DATABASE())"

export async function lockCustomers(connection) {
  const [[lock]] = await connection.query('SELECT GET_LOCK(' + directoryLock + ', 5) AS held')
  if (lock.held !== 1) throw Object.assign(new Error('Customer directory busy'), { code: 'DB_BUSY' })
}

// Named locks survive COMMIT and ROLLBACK. Never pool a connection still holding one.
export async function releaseCustomers(connection) {
  try {
    await connection.query('SELECT RELEASE_LOCK(' + directoryLock + ')')
    connection.release()
  } catch {
    connection.destroy()
  }
}

// Tickets have no WhatsApp field and only show GST for companies.
export function ticketProfile(values, directoryCustomer) {
  const { name, type, contact, mobile, email, address, gst = '' } = values
  if (![name, contact, mobile, email, address, gst].some(Boolean)) return null
  return directoryCustomer({ name, type, contact, mobile, email, address, gst }, 0)
}

export async function registerTicketCustomer(connection, profile, check) {
  // Imported and renamed customers may have IDs unrelated to their current details.
  const exact = `archivedAt IS NULL AND name = ? AND BINARY name = ? AND type = ? AND BINARY contact = ?
    AND BINARY mobile = ? AND BINARY email = ? AND BINARY address = ?
    AND (type = 'Individual' OR BINARY gst = ?)`
  const params = [
    profile.name, profile.name, profile.type, profile.contact, profile.mobile,
    profile.email, profile.address, profile.gst,
  ]
  const [matches] = await connection.execute(
    `SELECT customer FROM customers WHERE ${exact} LIMIT 2`, params,
  )
  check(matches.length < 2, 'Multiple customers match. Select a saved customer in New Ticket.', 409)
  if (matches.length) {
    // Lock only the matching profile and recheck it in case of a concurrent edit or deletion.
    const [[current]] = await connection.execute(
      `SELECT customer FROM customers WHERE customer = ? AND ${exact} FOR UPDATE`,
      [matches[0].customer, ...params],
    )
    check(current, 'Customer changed. Search for the customer and try again.', 409)
    return current.customer
  }

  // The original ID may still belong to a renamed profile or a different type.
  const [[reserved]] = await connection.execute(
    'SELECT customer FROM customers WHERE customer = ?', [profile.customer],
  )
  if (reserved) profile.customer = 'CUST-' + randomBytes(10).toString('hex').toUpperCase()
  const inserted = await insertCustomers(connection, [profile], new Set())
  check(inserted === 1, 'Customer details changed. Search for the customer and try again.', 409)
  return profile.customer
}

// Leave room below the local 1 MiB packet limit, including protocol overhead.
const lookupBudget = 512 * 1024
const lookupSql = `SELECT customer, name, contact, mobile, email, address, whatsapp, gst
  FROM customers
  WHERE customer IN (?) OR (customer LIKE 'CUST-%' AND name IN (?))`

export function* lookupQueries(connection, rows, budget = lookupBudget) {
  const baseBytes = Buffer.byteLength(lookupSql) - 2 // Two placeholders
  const separatorBytes = 2 * Buffer.byteLength(', ')
  let bytes = baseBytes
  let ids = []
  let names = []

  function statement() {
    const sql = connection.format(lookupSql, [ids, names])
    if (Buffer.byteLength(sql) > budget) throw new RangeError('Customer lookup too large')
    return sql
  }

  for (const { customer, name } of rows) {
    const size =
      Buffer.byteLength(connection.escape(customer)) +
      Buffer.byteLength(connection.escape(name))
    if (ids.length && bytes + separatorBytes + size > budget) {
      yield statement()
      ids = []
      names = []
      bytes = baseBytes
    }
    bytes += size + (ids.length ? separatorBytes : 0)
    ids.push(customer)
    names.push(name)
  }
  if (ids.length) yield statement()
}

export async function existingCustomerIds(connection, rows, generatedCustomerId) {
  const seen = new Set()
  // Finish all lookups before inserting, even for duplicates in later batches.
  for (const sql of lookupQueries(connection, rows)) {
    const [existing] = await connection.query(sql)
    for (const row of existing) {
      seen.add(row.customer)
      // Migrated records retain their original ID when the current hash differs.
      if (/^CUST-[0-9A-F]{20}$/.test(row.customer)) seen.add(generatedCustomerId(row))
    }
  }
  return seen
}

const columns = [
  'customer',
  'name',
  'type',
  'contact',
  'mobile',
  'email',
  'address',
  'whatsapp',
  'gst',
]
const insertSql = 'INSERT INTO customers (' + columns.join(', ') + ') VALUES ?'

function* insertBatches(connection, rows, seen) {
  const overhead = Buffer.byteLength(insertSql)
  let bytes = overhead
  let batch = []
  for (const row of rows) {
    if (seen.has(row.customer)) continue
    seen.add(row.customer)
    const values = columns.map((key) => row[key])
    const size = Buffer.byteLength(connection.format('?', [[values]])) + 2
    if (batch.length && (bytes + size > lookupBudget || batch.length >= 128)) {
      yield batch
      batch = []
      bytes = overhead
    }
    if (size + overhead > lookupBudget) throw new RangeError('Customer row too large')
    bytes += size
    batch.push(values)
  }
  if (batch.length) yield batch
}

async function insertBatch(connection, batch) {
  try {
    const [result] = await connection.query(insertSql, [batch])
    if (result.warningStatus) {
      const message = 'Could not store all customer details. No customers were imported.'
      throw Object.assign(new Error(message), { status: 400, publicMessage: message })
    }
    return result.affectedRows
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error
    // InnoDB rolls back the failed statement. Split only duplicate races, in input order.
    if (batch.length === 1) return 0
    const middle = Math.floor(batch.length / 2)
    const first = await insertBatch(connection, batch.slice(0, middle))
    const second = await insertBatch(connection, batch.slice(middle))
    return first + second
  }
}

export async function insertCustomers(connection, rows, seen) {
  let imported = 0
  for (const batch of insertBatches(connection, rows, seen)) {
    imported += await insertBatch(connection, batch)
  }
  return imported
}

// Only the fixed customer aliases in the history and deletion queries are used here.
export function legacyTicketMatch(alias) {
  return `(${alias}.name <> '' AND BINARY LOWER(t.name) = LOWER(${alias}.name)
    AND ((${alias}.mobile <> '' AND BINARY t.mobile = ${alias}.mobile)
      OR (${alias}.email <> '' AND BINARY LOWER(t.email) = LOWER(${alias}.email))))`
}

export async function linkedTickets(connection, serial, lock) {
  // Explicit links take precedence. Include hidden customers in the ambiguity check.
  const [rows] = await connection.execute(
    `SELECT t.id FROM tickets t JOIN customers c ON c.serial = ?
     WHERE CASE
       WHEN t.customer <> '' THEN t.customer = BINARY c.customer
       WHEN BINARY LEFT(t.historyKey, 3) = 'id:' THEN t.historyKey = BINARY CONCAT('id:', c.customer)
       ELSE ${legacyTicketMatch('c')}
         AND NOT EXISTS (
           SELECT 1 FROM customers other
           WHERE other.serial <> c.serial AND ${legacyTicketMatch('other')}
         )
     END ORDER BY t.id${lock ? ' FOR UPDATE' : ''}`,
    [serial],
  )
  return rows.map(row => row.id)
}
