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

// Remember a conflict before a profile disappears or either side changes its details.
// Hidden profiles still count. Explicit links always take precedence.
export async function protectAmbiguousHistory(connection, { serial, ticketId }) {
  const target = serial ? 'c.serial = ?' : 't.id = ?'
  await connection.execute(
    `UPDATE tickets t
       JOIN customers c ON ${target} AND ${legacyTicketMatch('c')}
       JOIN customers other ON other.serial <> c.serial AND ${legacyTicketMatch('other')}
     SET t.legacyDisputed = TRUE
     WHERE t.customer = '' AND t.legacyDisputed = FALSE
       AND (t.historyKey IS NULL OR BINARY LEFT(t.historyKey, 3) <> 'id:')`,
    [serial ?? ticketId],
  )
}

export async function deleteCustomerHistory(connection, serial) {
  // Explicit links take precedence. Include hidden customers in the ambiguity check.
  await connection.execute(
    `DELETE t FROM tickets t JOIN customers c ON c.serial = ?
     WHERE CASE
       WHEN t.customer <> '' THEN t.customer = BINARY c.customer
       WHEN BINARY LEFT(t.historyKey, 3) = 'id:' THEN t.historyKey = BINARY CONCAT('id:', c.customer)
       ELSE t.legacyDisputed = FALSE AND ${legacyTicketMatch('c')}
         AND NOT EXISTS (
           SELECT 1 FROM customers other
           WHERE other.serial <> c.serial AND ${legacyTicketMatch('other')}
         )
     END`,
    [serial],
  )
}
