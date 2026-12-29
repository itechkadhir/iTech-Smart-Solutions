import { customerRegisterBatchSize, recordPageSize, serviceCallTypes, ticketBatchSize, ticketHistorySize } from '../shared/recordOptions.mjs'
import { customerKey } from '../shared/customerKey.mjs'
import { addTicketApprovals } from './signing/ticketApproval.js'
import { orderBy, seekAfter, ticketFilters, ticketOrder, ticketStatusSql } from './recordOrder.js'

const customerFields =
  'c.serial, c.customer, c.type, c.name, c.contact, c.mobile, c.email, c.gst, c.address, c.whatsapp'
const ticketFields =
  'id, customer, name, mobile, email, historyKey, department, priority, requestType, issue, date, status'
const directorySize = 64

// All identifiers here are constants. Search text is bound as data, including
// literal %, _ and backslashes. Binary comparison keeps accents significant.
function predicates({ term, mobile, name }) {
  const values = []
  function bind(value) {
    values.push(value)
    return '?'
  }
  function contains(column, text) {
    return `LOCATE(BINARY ${bind(text)}, BINARY LOWER(${column})) > 0`
  }
  function phone(column, digits) {
    const clean = `REGEXP_REPLACE(${column}, '[^0-9]', '')`
    const partial = `LOCATE(${bind(digits)}, ${clean}) > 0`
    if (!/^(?:0|91|0091)?\d{10}$/.test(digits)) return partial
    return `(${partial} OR (${clean} REGEXP '^(0|91|0091)?[0-9]{10}$'
            AND RIGHT(${clean}, 10) = ${bind(digits.slice(-10))}))`
  }
  function advanced(alias) {
    const tests = []
    if (mobile) tests.push(phone(alias + '.mobile', mobile))
    if (name) tests.push(contains(alias + '.name', name))
    return tests
  }
  function quick(alias) {
    const columns = ['customer', 'name', 'email', 'mobile']
    if (alias === 't') columns.push('id')
    if (alias === 'c') columns.push('contact', 'whatsapp', 'address', 'gst')
    const any = columns.map((key) => contains(alias + '.' + key, term))
    const digits = /^[+()\d\s.-]+$/.test(term) && term.replace(/\D/g, '')
    if (digits) {
      any.push(phone(alias + '.mobile', digits))
      if (alias === 'c') any.push(phone('c.whatsapp', digits))
    }
    return '(' + any.join(' OR ') + ')'
  }
  return { values, advanced, quick, bind }
}

export async function searchCustomers(db, search, before, history) {
  const { advanced, quick, bind, values } = predicates(search)
  const size = search.paged ? recordPageSize : search.register ? customerRegisterBatchSize : directorySize
  const tests = [...advanced('c'), 'c.archivedAt IS NULL']
  if (search.term) tests.push(quick('c'))
  if (history) tests.push('c.hiddenFromHistory = 0')
  if (history && search.customerType) tests.push('c.type = ' + bind(search.customerType))
  const label = "LOWER(COALESCE(NULLIF(TRIM(c.name), ''), TRIM(c.contact), ''))"
  const alphabetical = search.sort === 'az' || search.sort === 'za'
  const fields = alphabetical
    ? [
        [label + " = ''", 'ASC'],
        [label, search.sort === 'az' ? 'ASC' : 'DESC'],
        ['c.serial', 'DESC'],
      ]
    : [['c.serial', search.sort === 'serialAsc' ? 'ASC' : 'DESC']]
  if (before) tests.push(seekAfter(fields, alphabetical ? before : [before], bind))
  const order = orderBy(fields)
  const nameKey = alphabetical ? label : 'NULL'
  const where = tests.length ? 'WHERE ' + tests.join(' AND ') : ''
  // Only rank keys. Keep large addresses out of the window's temporary rows.
  const count = before ? 'NULL' : 'COUNT(*) OVER ()'
  const [rows] = await db.execute(
    `SELECT ${customerFields}, p.matches, ${nameKey} AS nameKey FROM (
       SELECT c.serial, ${count} AS matches FROM customers c ${where}
       ORDER BY ${order} LIMIT ${size + 1} OFFSET ${((search.batch ?? 1) - 1) * size}
     ) p JOIN customers c ON c.serial = p.serial ORDER BY ${order}`,
    values,
  )
  const more = rows.length > size
  if (more) rows.pop()
  let hasCustomers = Boolean(rows.length)
  if (!history && !hasCustomers && !before) {
    const [available] = await db.query('SELECT 1 FROM customers WHERE archivedAt IS NULL LIMIT 1')
    hasCustomers = Boolean(available.length)
  }
  const last = rows.at(-1)
  return {
    hasCustomers,
    rows: rows.map(({ matches, nameKey, ...row }) => row),
    total: before ? undefined : (rows[0]?.matches ?? 0),
    next: !more
      ? null
      : alphabetical
        ? [Number(!last.nameKey), last.nameKey, last.serial]
        : last.serial,
  }
}

export async function ticketPage(db, ids, format) {
  if (!ids.length) return []
  const [rows] = await db.query(`SELECT ${ticketFields} FROM tickets WHERE archivedAt IS NULL AND id IN (?)`, [
    ids,
  ])
  const byId = new Map(rows.map((row) => [row.id, format(row)]))
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

export async function recentTickets(db, format) {
  const [rows] = await db.query(
    `SELECT ${ticketFields} FROM tickets WHERE archivedAt IS NULL ORDER BY createdAt DESC, id DESC LIMIT 4`,
  )
  return rows.map(format)
}

// Only tickets with a signature or an open invitation need a review check.
// Verify in batches using the same customer and content checks as the register.
async function matchingApprovals(db, tests, values) {
  const candidate = `(EXISTS (SELECT 1 FROM ticket_signatures s WHERE s.ticketId = t.id)
    OR EXISTS (SELECT 1 FROM ticket_approvals a WHERE a.ticketId = t.id
      AND (a.signedAt IS NOT NULL OR (a.tokenHash IS NOT NULL AND a.expiresAt > UTC_TIMESTAMP(3)))))`
  const [rows] = await db.execute(
    `SELECT t.id FROM tickets t WHERE ${[...tests, candidate].join(' AND ')}`, values,
  )
  const approved = []
  const waiting = new Set()
  for (let start = 0; start < rows.length; start += ticketBatchSize) {
    const batch = rows.slice(start, start + ticketBatchSize)
    await addTicketApprovals(db, batch)
    for (const row of batch) {
      if (row.customerApproval === 'approved') approved.push(row.id)
      if (row.customerApproval === 'waiting') waiting.add(row.id)
    }
  }
  return { approved, waiting }
}

export async function searchTickets(db, search, format) {
  const { values, advanced, quick, bind } = predicates(search)
  const tests = [...advanced('t'), 't.archivedAt IS NULL']
  if (search.term) {
    // Include customers hidden only from the directory. A linked GST match
    // must satisfy the same mobile and company filters as the saved customer.
    const direct = quick('t')
    const customer = [...advanced('c'), quick('c')]
    tests.push(`(${direct} OR BINARY t.customer IN
      (SELECT c.customer FROM customers c WHERE ${customer.join(' AND ')}))`)
  }
  tests.push(...ticketFilters(search, bind))
  if (search.requestTypes?.length) {
    const types = [...search.requestTypes]
    if (types.includes('Service request')) types.push('Service request / Calls')
    tests.push('BINARY t.requestType IN (' + types.map(bind).join(',') + ')')
  }
  if (search.status) tests.push(`BINARY (${ticketStatusSql}) = ${bind(search.status)}`)
  if (search.department) tests.push('BINARY t.department = ' + bind(search.department))
  if (serviceCallTypes.includes(search.requestType)) {
    tests.push(`EXISTS (
      SELECT 1 FROM service_reports r WHERE r.ticketId = t.id
        AND JSON_UNQUOTE(JSON_EXTRACT(r.details, '$.serviceType')) = ${bind(search.requestType)}
    )`)
  } else if (search.requestType) {
    const types = [search.requestType]
    if (search.requestType === 'Project') types.push('New project / Installation')
    if (search.requestType === 'Service request') types.push('Service request / Calls')
    tests.push(`BINARY t.requestType IN (${types.map(bind).join(',')})`)
  }
  if (search.groupStatus) tests.push(`${ticketStatusSql} = ${bind(search.groupStatus)}`)
  if (search.from) tests.push('t.date >= ' + bind(search.from))
  if (search.until) tests.push('t.date < ' + bind(search.until))
  if (!search.approval) return ticketResults(db, search, format, tests, values)

  // Apply approval before ordering and pagination, including for negative matches.
  const { approved, waiting } = await matchingApprovals(db, tests, values)
  const positive = search.approval === 'Approved'
  if (approved.length) {
    tests.push(`t.id ${positive ? 'IN' : 'NOT IN'} (${approved.map(bind).join(',')})`)
  } else if (positive) tests.push('FALSE')
  const result = await ticketResults(db, search, format, tests, values)
  if (search.includeApproval && result.rows) {
    for (const row of result.rows) {
      row.customerApproval = positive ? 'approved' : waiting.has(row.id) ? 'waiting' : 'not-approved'
    }
    // An invitation can become a match even while the Approved list is empty.
    if (waiting.size) result.refreshPending = true
  }
  return result
}

async function ticketResults(db, search, format, tests, values) {
  const where = tests.length ? 'WHERE ' + tests.join(' AND ') : ''
  if (search.paged) {
    const page = await readTicketPage(db, search, tests, values, ticketFields)
    return { ...page, rows: page.rows.map(format) }
  }
  // Collapsed lists transfer a bounded first page. Only Show more requests
  // the ordered keys for direct jumps to distant pages without OFFSET drift.
  const order = orderBy(ticketOrder(search.sort))
  const ordered = `FROM tickets t ${where} ORDER BY ${order}`
  if (search.expanded) {
    const [keys] = await db.execute('SELECT t.id ' + ordered, values)
    return keys.map((row) => row.id)
  }
  const size = search.requestTypes ? recordPageSize : ticketBatchSize
  const [rows] = await db.execute(
    `SELECT ${ticketFields}, p.matches FROM (
       SELECT t.id AS job, COUNT(*) OVER () AS matches ${ordered} LIMIT ${size}
       OFFSET ${((search.batch ?? 1) - 1) * size}
     ) p JOIN tickets t ON t.id = p.job ORDER BY ${order}`,
    values,
  )
  return {
    rows: rows.map(({ matches, ...ticket }) => format(ticket)),
    total: rows[0]?.matches ?? 0,
  }
}

export async function ticketHistory(db, key, options = {}) {
  const customer = key.startsWith('id:') ? key.slice(3) : ''
  const values = [customer, key]
  const filters = ticketFilters(options, (value) => {
    values.push(value)
    return '?'
  })
  filters.push('t.archivedAt IS NULL')
  if (options.batch) {
    const size = ticketHistorySize
    const offset = (options.batch - 1) * size
    if (!customer) {
      // Legacy customer names need the original JS matching rules.
      const all = await ticketHistory(db, key, { ...options, batch: undefined })
      const index = options.selectedId ? all.findIndex(row => row.id === options.selectedId) : offset
      const start = Math.floor(Math.max(0, index) / size) * size
      return {
        rows: all.slice(start, start + size),
        total: all.length,
        ...(options.selectedId && { batch: start / size + 1 }),
      }
    }
    const source = `FROM tickets t WHERE (customer = BINARY ? OR (customer = '' AND historyKey = BINARY ?))
       ${filters.map(condition => 'AND ' + condition).join(' ')}`
    const order = orderBy(ticketOrder(options.sort))
    if (options.selectedId) {
      // Locate and read the target page in one snapshot. Only return its summaries.
      const [rows] = await db.execute(
        `WITH ranked AS (
           SELECT t.id, ROW_NUMBER() OVER (ORDER BY ${order}) - 1 AS rowIndex ${source}
         ), located AS (
           SELECT id, rowIndex, COUNT(*) OVER () AS matches,
                  MAX(CASE WHEN BINARY id = BINARY ? THEN rowIndex END) OVER () AS targetIndex
             FROM ranked
         )
         SELECT t.id, t.date, t.priority, ${ticketStatusSql} AS status, p.matches,
                (p.rowIndex DIV ${size}) + 1 AS batch
           FROM located p JOIN tickets t ON t.id = p.id
          WHERE (p.rowIndex DIV ${size}) = (COALESCE(p.targetIndex, 0) DIV ${size})
          ORDER BY p.rowIndex`,
        [...values, options.selectedId],
      )
      return {
        rows: rows.map(({ id, date, priority, status }) => ({ id, date, priority, status })),
        total: rows[0]?.matches ?? 0,
        batch: rows[0]?.batch ?? 1,
      }
    }
    const [rows] = await db.execute(
      `SELECT id, date, priority, ${ticketStatusSql} AS status, COUNT(*) OVER () AS matches
       ${source} ORDER BY ${order} LIMIT ${size} OFFSET ${offset}`,
      values,
    )
    return { rows: rows.map(({ id, date, priority, status }) => ({ id, date, priority, status })),
      total: rows[0]?.matches ?? 0 }
  }
  if (options.paged) {
    const columns = `id, date, priority, ${ticketStatusSql} AS status`
    if (customer) {
      const linked = "(customer = BINARY ? OR (customer = '' AND historyKey = BINARY ?))"
      return readTicketPage(db, options, [linked, ...filters], values, columns)
    }

    // Legacy jobs without an ID can share a name. Preserve the exact customerKey
    // comparison, including normalization of email, phone and historical edits.
    const unlinked = "customer = '' AND (historyKey = BINARY ? OR historyKey IS NULL OR historyKey = '')"
    return readTicketPage(
      db,
      options,
      [unlinked, ...filters],
      values.slice(1),
      columns + ', customer, name, email, mobile, historyKey',
      key,
    )
  }
  const [rows] = await db.execute(
    `SELECT id, customer, name, email, mobile, historyKey, date, priority, ${ticketStatusSql} AS status
       FROM tickets t
      WHERE (customer = BINARY ? OR (customer = '' AND historyKey = BINARY ?))
        ${filters.map((condition) => 'AND ' + condition).join(' ')}
      ORDER BY ${orderBy(ticketOrder(options.sort))}`,
    values,
  )
  return rows
    .filter((row) => customerKey(row) === key)
    .map(({ id, date, priority, status }) => ({ id, date, priority, status }))
}

// Seek by the full sort key. Only the first request needs the matching count.
// The inner query sorts keys only, keeping long issue text out of the sort.
async function readTicketPage(db, options, tests, values, columns, legacyKey) {
  const fields = ticketOrder(options.sort)
  const order = orderBy(fields)
  const keys = fields.map(([column], i) => `(${column}) AS k${i}`)
  const where = tests.length ? 'WHERE ' + tests.join(' AND ') : ''
  const batchSize = legacyKey ? 256 : recordPageSize + 1
  const rows = []
  let cursor = options.cursor
  let matches = 0
  let last

  do {
    const params = [...values]
    const seek = cursor
      ? (where ? ' AND ' : 'WHERE ') + seekAfter(fields, cursor, (value) => {
          params.push(value)
          return '?'
        })
      : ''
    const [batch] = await db.execute(
      `SELECT ${columns}, p.* FROM (
         SELECT t.id AS job, ${keys.join(', ')} FROM tickets t ${where} ${seek}
         ORDER BY ${order} LIMIT ${batchSize}
       ) p JOIN tickets t ON t.id = p.job ORDER BY ${order}`,
      params,
    )
    for (const row of batch) {
      cursor = fields.map((_, i) => row['k' + i])
      if (legacyKey && customerKey(row) !== legacyKey) continue
      matches++
      if (matches > recordPageSize) {
        if (!legacyKey || options.cursor) break
        continue
      }
      last = cursor
      const { job, ...record } = row
      fields.forEach((_, i) => delete record['k' + i])
      const { id, date, priority, status } = record
      rows.push(legacyKey ? { id, date, priority, status } : record)
    }
    if (!legacyKey || batch.length < batchSize) break
  } while (!options.cursor || matches <= recordPageSize)

  const next = matches > recordPageSize
    ? Buffer.from(JSON.stringify(last)).toString('base64url')
    : null
  let total = options.cursor ? undefined : matches
  if (!legacyKey && total > recordPageSize) {
    const [[count]] = await db.execute(
      `SELECT COUNT(*) AS total FROM tickets t ${where}`,
      values,
    )
    total = count.total
  }
  return { rows, total, next }
}
