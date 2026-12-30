import { createHash, randomBytes } from 'node:crypto'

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

// Use the original field order and optional GST field for compatibility with
// existing IDs. The customer type is part of an exact profile match.
function profileKey(row) {
  return JSON.stringify({
    customer: '', name: row.name, type: row.type, contact: row.contact,
    mobile: row.mobile, email: row.email, address: row.address, whatsapp: row.whatsapp,
    ...(row.gst && { gst: row.gst }),
  })
}

function generatedCustomerId(key) {
  const hash = createHash('sha256').update(key).digest('hex')
  return 'CUST-' + hash.slice(0, 20).toUpperCase()
}

const freshId = () => 'CUST-' + randomBytes(10).toString('hex').toUpperCase()

// Tickets have no WhatsApp field and only show GST for companies.
export function ticketProfile(values, directoryCustomer) {
  const { name, type, contact, mobile, email, address, gst = '' } = values
  if (![name, contact, mobile, email, address, gst].some(Boolean)) return null
  const profile = directoryCustomer({ name, type, contact, mobile, email, address, gst }, 0)
  profile.customer = generatedCustomerId(profileKey(profile))
  return profile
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
  if (reserved) profile.customer = freshId()
  const inserted = await insertCustomers(connection, [profile], new Set())
  check(inserted === 1, 'Customer details changed. Search for the customer and try again.', 409)
  return profile.customer
}

// Leave room below the local 1 MiB packet limit, including protocol overhead.
const lookupBudget = 512 * 1024
const lookupSql = `SELECT customer, name, type, contact, mobile, email, address, whatsapp, gst
  FROM customers WHERE customer IN (?)`
const matchName = ' OR name IN (?)'

export function* lookupQueries(connection, rows, budget = lookupBudget) {
  const baseBytes = Buffer.byteLength(lookupSql + matchName) - 2 // Two placeholders
  const separatorBytes = 2 * Buffer.byteLength(', ')
  let bytes = baseBytes
  let ids = []
  let names = []

  function statement() {
    const sql = names.length
      ? connection.format(lookupSql + matchName, [ids, names])
      : connection.format(lookupSql, [ids])
    if (Buffer.byteLength(sql) > budget) throw new RangeError('Customer lookup too large')
    return sql
  }

  for (const { customer, name, explicit } of rows) {
    // Supplied IDs only need a primary-key lookup. Names narrow the search
    // for ID-less profiles whose saved ID can differ from today's generator.
    const size =
      Buffer.byteLength(connection.escape(customer)) +
      (explicit ? 0 : Buffer.byteLength(connection.escape(name)))
    if (ids.length && bytes + separatorBytes + size > budget) {
      yield statement()
      ids = []
      names = []
      bytes = baseBytes
    }
    bytes += size + (ids.length ? separatorBytes : 0)
    ids.push(customer)
    if (!explicit) names.push(name)
  }
  if (ids.length) yield statement()
}

export async function planCustomerImport(connection, rows, rowNumbers, check) {
  const candidates = rows.map((row, index) => {
    const key = profileKey(row)
    const blank = !rowNumbers && rows.length === 1 && !Object.entries(row).some(([field, value]) => field !== 'type' && value)
    return { ...row, key, customer: row.customer || (blank ? freshId() : generatedCustomerId(key)),
      explicit: blank || Boolean(row.customer), number: rowNumbers?.[index] ?? index + 1 }
  })
  const ids = new Map()
  const profiles = new Set()
  // Match actual saved details, including older generated IDs and archived
  // customers. Never re-key, update or unarchive a record during import.
  for (const sql of lookupQueries(connection, candidates)) {
    const [existing] = await connection.query(sql)
    for (const row of existing) {
      const key = profileKey(row)
      ids.set(row.customer, { key })
      profiles.add(key)
    }
  }

  function checkMatch(row, prior) {
    const source = prior.number ? 'row ' + prior.number : 'an existing customer'
    check(row.key === prior.key,
      'Row ' + row.number + ' has the same customer ID as ' + source +
      ' but different details. Check the ID and customer details. No customers were imported.', 409)
  }

  // Reserve supplied IDs first, even if a matching row without an ID comes
  // earlier in the workbook. Keep different supplied IDs distinct.
  const pending = new Set()
  for (const row of candidates) {
    if (!row.explicit) continue
    const prior = ids.get(row.customer)
    if (prior) {
      checkMatch(row, prior)
      continue
    }
    ids.set(row.customer, row)
    profiles.add(row.key)
    pending.add(row)
  }

  for (const row of candidates) {
    if (row.explicit || profiles.has(row.key)) continue
    const prior = ids.get(row.customer)
    if (prior) {
      // Older Individuals were assigned the corresponding Company's ID.
      // Leave that ID and its ticket links in place, assigning a fresh one
      // only to the new counterpart. Replays will match its exact profile.
      const otherType = row.type === 'Company' ? 'Individual' : 'Company'
      if (prior.key === profileKey({ ...row, type: otherType })) row.customer = freshId()
      else checkMatch(row, prior)
    }
    ids.set(row.customer, row)
    profiles.add(row.key)
    pending.add(row)
  }
  return candidates.filter(row => pending.has(row))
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
