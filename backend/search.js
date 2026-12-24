import { streamRows } from './runtime.js'
import { signatureCustomer } from './recordVersions.js'
import { allowsTicketApproval, recordPageSize, serviceCallTypes } from '../shared/recordOptions.mjs'
import { customerKey } from '../shared/customerKey.mjs'
import { orderBy, seekAfter, ticketFilters, ticketOrder } from './recordOrder.js'

const customerFields =
  'c.serial, c.customer, c.type, c.name, c.contact, c.mobile, c.email, c.gst, c.address, c.whatsapp'
const ticketFields =
  'id, customer, name, mobile, email, historyKey, department, priority, requestType, issue, date, status'
const directorySize = 64
const ticketSize = 60

export function phoneDigits(term) {
  return /^[+()\d\s.-]+$/.test(term) ? term.replace(/\D/g, '') : ''
}

// Callers supply a fixed column name. Keep phone inputs in the parameter list.
export function phoneMatch(column, digits, values) {
  const clean = `REGEXP_REPLACE(${column}, '[^0-9]', '')`
  const partial = `LOCATE(?, ${clean}) > 0`
  values.push(digits)
  if (!/^(?:0|91|0091)?\d{10}$/.test(digits)) return partial
  values.push(digits.slice(-10))
  return `(${partial} OR (${clean} REGEXP '^(0|91|0091)?[0-9]{10}$'
          AND RIGHT(${clean}, 10) = ?))`
}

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
  function advanced(alias) {
    const tests = []
    if (mobile) tests.push(phoneMatch(alias + '.mobile', mobile, values))
    if (name) tests.push(contains(alias + '.name', name))
    return tests
  }
  function quick(alias) {
    const columns = ['customer', 'name', 'email', 'mobile']
    if (alias === 'c') columns.push('contact', 'whatsapp', 'address', 'gst')
    const any = columns.map((key) => contains(alias + '.' + key, term))
    const digits = phoneDigits(term)
    if (digits) {
      any.push(phoneMatch(alias + '.mobile', digits, values))
      if (alias === 'c') any.push(phoneMatch('c.whatsapp', digits, values))
    }
    return '(' + any.join(' OR ') + ')'
  }
  return { values, advanced, quick, bind }
}

export async function searchCustomers(db, search, before, history) {
  const { advanced, quick, bind, values } = predicates(search)
  const size = search.paged ? recordPageSize : directorySize
  const tests = advanced('c')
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
       ORDER BY ${order} LIMIT ${size + 1}
     ) p JOIN customers c ON c.serial = p.serial ORDER BY ${order}`,
    values,
  )
  const more = rows.length > size
  if (more) rows.pop()
  let hasCustomers = Boolean(rows.length)
  if (!history && !hasCustomers && !before) {
    const [available] = await db.query('SELECT 1 FROM customers LIMIT 1')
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
  const [rows] = await db.query(`SELECT ${ticketFields} FROM tickets WHERE id IN (?)`, [
    ids,
  ])
  const byId = new Map(rows.map((row) => [row.id, format(row)]))
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

export async function searchTickets(db, search, format, res) {
  const { values, advanced, quick, bind } = predicates(search)
  const tests = advanced('t')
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
    if (types.includes('Project')) types.push('New project / Installation')
    if (types.includes('Service request')) types.push('Service request / Calls')
    tests.push(`BINARY t.requestType IN (${types.map(bind).join(',')})`)
  }
  if (search.approvals?.length) {
    tests.push("t.requestType IN ('Service request', 'Service request / Calls')")
    if (search.approvals.length === 1 && search.approvals[0] === 'Approved') {
      tests.push('EXISTS (SELECT 1 FROM ticket_signatures s WHERE s.ticketId = t.id)')
    }
  }
  for (const key of ['status', 'department']) {
    if (search[key]) tests.push(`BINARY t.${key} = ${bind(search[key])}`)
  }
  if (serviceCallTypes.includes(search.requestType)) {
    // Warranty can be the ticket request itself or the service call on a report.
    const warranty = search.requestType === 'Warranty' ? "BINARY t.requestType = 'Warranty' OR " : ''
    tests.push(`(${warranty}EXISTS (
      SELECT 1 FROM service_reports r WHERE r.ticketId = t.id
        AND JSON_UNQUOTE(JSON_EXTRACT(r.details, '$.serviceType')) = ${bind(search.requestType)}
    ))`)
  } else if (search.requestType) {
    const types = [search.requestType]
    if (search.requestType === 'Project') types.push('New project / Installation')
    if (search.requestType === 'Service request') types.push('Service request / Calls')
    tests.push(`BINARY t.requestType IN (${types.map(bind).join(',')})`)
  }
  if (search.groupStatus) tests.push('t.status = ' + bind(search.groupStatus))
  if (search.from) tests.push('t.date >= ' + bind(search.from))
  if (search.until) tests.push('t.date < ' + bind(search.until))
  const where = tests.length ? 'WHERE ' + tests.join(' AND ') : ''
  if (search.paged) {
    // Match the current customer just as View Tickets does, without fetching drawings.
    const columns = `${ticketFields}, editVersion, createdAt,
      (SELECT s.customerHash FROM ticket_signatures s WHERE s.ticketId = t.id) AS approvalHash`
    const page = await readTicketPage(db, search, tests, values, columns)
    const rows = page.rows.map(({ approvalHash, ...ticket }) => {
      if (allowsTicketApproval(ticket.requestType)) {
        ticket.approved = Boolean(approvalHash?.equals(signatureCustomer(ticket)))
      }
      return format(ticket)
    })
    return { ...page, rows }
  }
  // Collapsed lists transfer a bounded first page. Only Show more requests
  // the ordered keys for direct jumps to distant pages without OFFSET drift.
  const order = orderBy(ticketOrder(search.sort))
  const ordered = `FROM tickets t ${where} ORDER BY ${order}`
  if (search.expanded) {
    return streamRows(db, res, 'SELECT t.id ' + ordered, values, row => row.id)
  }
  const [rows] = await db.execute(
    `SELECT ${ticketFields}, p.matches FROM (
       SELECT t.id AS job, COUNT(*) OVER () AS matches ${ordered} LIMIT ${ticketSize}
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
  if (options.paged) {
    const columns = 'id, date, priority, status'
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
    `SELECT id, customer, name, email, mobile, historyKey, date, priority, status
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
  // A stored signature can belong to a previous customer. Check the same
  // identity as View Tickets before counting matches and choosing the cursor.
  const approval = options.approvals?.length === 1 ? options.approvals[0] : null
  const scan = legacyKey || approval
  const batchSize = scan ? 256 : recordPageSize + 1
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
      if (approval) {
        const approved = Boolean(row.approvalHash?.equals(signatureCustomer(row)))
        if (approved !== (approval === 'Approved')) continue
      }
      matches++
      if (matches > recordPageSize) {
        if (!scan || options.cursor) break
        continue
      }
      last = cursor
      const { job, ...record } = row
      fields.forEach((_, i) => delete record['k' + i])
      const { id, date, priority, status } = record
      rows.push(legacyKey ? { id, date, priority, status } : record)
    }
    if (!scan || batch.length < batchSize) break
  } while (!options.cursor || matches <= recordPageSize)

  const next = matches > recordPageSize
    ? Buffer.from(JSON.stringify(last)).toString('base64url')
    : null
  let total = options.cursor ? undefined : matches
  if (!scan && total > recordPageSize) {
    const [[count]] = await db.execute(
      `SELECT COUNT(*) AS total FROM tickets t ${where}`,
      values,
    )
    total = count.total
  }
  return { rows, total, next }
}
