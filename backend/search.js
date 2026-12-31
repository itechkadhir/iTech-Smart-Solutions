import { customerRegisterBatchSize, recordPageSize, serviceCallTypes, ticketBatchSize, ticketHistorySize } from '../shared/recordOptions.mjs'
import { customerKey } from '../shared/customerKey.mjs'
import { transaction } from './recordVersions.js'
import { addTicketApprovals } from './signing/ticketApproval.js'
import { orderBy, seekAfter, ticketFilters, ticketOrder, ticketStatusSql } from './recordOrder.js'

const customerFields =
  'c.serial, c.customer, c.type, c.name, c.contact, c.mobile, c.email, c.gst, c.address, c.whatsapp'
const ticketFields =
  'id, customer, name, mobile, email, historyKey, department, priority, requestType, issue, date, status'
const directorySize = 64
const contactFields = ['customer', 'name', 'email', 'mobile']
const searchable = {
  t: [...contactFields, 'id'],
  c: [...contactFields, 'contact', 'whatsapp', 'address', 'gst'],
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
    const any = searchable[alias].map((key) => contains(alias + '.' + key, term))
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

// Read possible approvals from the two evidence tables, not every ticket.
// The most recent invitation and the current customer, products and AMC still
// have to pass the same checks as an unfiltered page before an ID can match.
async function matchingApprovals(db, tests, values) {
  const approved = []
  const waiting = new Set()
  const limit = 256
  let after
  for (;;) {
    const seek = after === undefined ? '' : ' AND ticketId > ?'
    const [batch] = await db.execute(
      `SELECT t.id FROM (
         SELECT ticketId FROM ticket_signatures WHERE contentHash IS NOT NULL${seek}
         UNION
         SELECT ticketId FROM ticket_approvals
          WHERE (signedAt IS NOT NULL OR (tokenHash IS NOT NULL AND expiresAt > UTC_TIMESTAMP(3)))${seek}
       ) evidence JOIN tickets t ON t.id = evidence.ticketId
       WHERE ${tests.join(' AND ')} ORDER BY t.id LIMIT ${limit}`,
      seek ? [after, after, ...values] : values,
    )
    await addTicketApprovals(db, batch)
    for (const row of batch) {
      if (row.customerApproval === 'approved') approved.push(row.id)
      if (row.customerApproval === 'waiting') waiting.add(row.id)
    }
    if (batch.length < limit) return { approved, waiting }
    after = batch.at(-1).id
  }
}

// Full ticket numbers and names must still match substrings and customer
// fields. For several different literal searches arriving together, narrow
// the scan once, then run each original predicate on those keys in the same
// snapshot. Keep the regular plan for phone aliases and broad matches.
const candidateLimit = 256
const literal = /^(?=.*[a-z])[a-z0-9 _/-]{4,80}$/

// Group literal alternatives by shared prefixes so a run of related names
// or ticket numbers checks the common part only once. If one term already
// covers the whole group, the later per-search predicates distinguish it.
function candidatePattern(terms) {
  const groups = new Map()
  for (const term of terms) {
    const key = term[0]
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(term)
  }
  const alternatives = []
  for (const group of groups.values()) {
    const first = group[0]
    if (group.length === 1) {
      alternatives.push(first)
      continue
    }
    let length = 1
    while (length < first.length && group.every(term => term[length] === first[length])) length++
    const prefix = first.slice(0, length)
    if (group.includes(prefix)) alternatives.push(prefix)
    else alternatives.push(prefix + '(?:' + candidatePattern(group.map(term => term.slice(length))) + ')')
  }
  return alternatives.join('|')
}

async function candidateKeys(connection, terms) {
  const pattern = candidatePattern(terms)
  // Only allowlisted ASCII text and the grouping operators above reach REGEXP.
  // LOWER uses each original column's collation, as in predicates().
  const fields = alias => 'CONCAT_WS(CHAR(0), ' +
    searchable[alias].map(key => `LOWER(${alias}.${key})`).join(', ') + ')'
  const [rows] = await connection.execute(
    `SELECT t.id, t.customer FROM tickets t WHERE t.archivedAt IS NULL AND (
       ${fields('t')} REGEXP BINARY ?
       OR t.customer COLLATE utf8mb4_nopad_bin IN (
         SELECT c.customer COLLATE utf8mb4_nopad_bin FROM customers c
         WHERE ${fields('c')} REGEXP BINARY ?
       )
     ) LIMIT ${candidateLimit + 1}`, [pattern, pattern],
  )
  if (rows.length > candidateLimit) return null
  const ids = rows.map(row => row.id)
  // For a handful of keys the extra query costs more than rechecking them.
  if (ids.length <= 8) {
    const keys = { ids, customers: [...new Set(rows.map(row => row.customer))] }
    return () => keys
  }

  // Only compare the bounded candidate set with each literal. Keep the text
  // in MariaDB and return every matching pair, including overlapping terms.
  // CHAR(0) separates fields and cannot occur in an eligible search.
  const literals = terms.map((_, i) => `SELECT ${i} AS idx, ? AS term`).join(' UNION ALL ')
  const [matches] = await connection.query(
    `SELECT q.idx, t.id, t.customer
       FROM tickets t
       LEFT JOIN customers c ON c.customer = t.customer COLLATE utf8mb4_bin
                            AND BINARY c.customer = BINARY t.customer
       JOIN (${literals}) q ON LOCATE(BINARY q.term, BINARY ${fields('t')}) > 0
                            OR LOCATE(BINARY q.term, BINARY ${fields('c')}) > 0
       WHERE t.id IN (?)`,
    [...terms, ids],
  )
  const byTerm = new Map(terms.map(term => [term, { ids: [], customers: [] }]))
  for (const row of matches) {
    const keys = byTerm.get(terms[row.idx])
    keys.ids.push(row.id)
    keys.customers.push(row.customer)
  }
  return term => byTerm.get(term)
}

export function ticketSearchBatch(db, load) {
  let pending
  let busy = 0
  async function flush(group) {
    if (group === pending) pending = undefined
    const terms = [...new Set(group.map(entry => entry.search.term))]
    let results
    if (terms.length >= 3) {
      try {
        results = await transaction(db, async connection => {
          const [[{ isolation }]] = await connection.query('SELECT @@tx_isolation AS isolation')
          if (isolation !== 'REPEATABLE-READ') return null
          const keysFor = await candidateKeys(connection, terms)
          if (!keysFor) return null
          const pages = []
          for (const { search } of group) pages.push(await load(search, connection, keysFor(search.term)))
          return pages
        })
      } catch (error) {
        // Retry separately so a failed batch cannot fail unrelated searches.
        console.warn('Ticket batch unavailable, reading separately', error.code ?? 'query error')
      }
    }
    group.forEach(({ resolve }, index) => resolve(results?.[index]))
  }
  return async search => {
    const eligible = search.batch && search.includeApproval && !search.approval && literal.test(search.term)
    if (!eligible) return load(search, db)
    busy++
    try {
      // Never hold an isolated lookup just in case another user searches.
      if (busy === 1) return await load(search, db)
      if (!pending || pending.length >= 64) {
        pending = []
        setTimeout(flush, 12, pending)
      }
      const page = await new Promise(resolve => pending.push({ search, resolve }))
      return page ?? await load(search, db)
    } finally {
      busy--
    }
  }
}

export async function searchTickets(db, search, format, candidates) {
  const { values, advanced, quick, bind } = predicates(search)
  const tests = [...advanced('t'), 't.archivedAt IS NULL']
  if (candidates) {
    if (!candidates.ids.length) return { rows: [], total: 0 }
    tests.push('t.id IN (' + bind(candidates.ids) + ')')
  }
  if (search.term) {
    // Include customers hidden only from the directory. A linked GST match
    // must satisfy the same mobile and company filters as the saved customer.
    const direct = quick('t')
    const customer = [...advanced('c'), quick('c')]
    if (candidates) customer.push('c.customer IN (' + bind(candidates.customers) + ')')
    // Matching binary, no-pad collations let MariaDB materialize the customer
    // keys once while preserving case, accents and trailing spaces.
    tests.push(`(${direct} OR t.customer COLLATE utf8mb4_nopad_bin IN
      (SELECT c.customer COLLATE utf8mb4_nopad_bin FROM customers c WHERE ${customer.join(' AND ')}))`)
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
  const unrestricted = tests.length === 1 && values.length === 0
  const { approved, waiting } = await matchingApprovals(db, tests, values)
  const positive = search.approval === 'Approved'
  // A positive set already passed all predicates in this transaction. Do not
  // rerun the customer search for it. Use a bound list, not one prepared
  // statement parameter for every approved ticket in a large register.
  let result
  if (positive) {
    result = await ticketResults(db, search, format, approved.length ? ['t.id IN (?)'] : ['FALSE'],
      approved.length ? [approved] : [], { verifiedTotal: approved.length })
  } else {
    // Avoid the expensive materialized NOT IN plan observed with 1,000+
    // exclusions. Each list is bound separately in the same page query.
    const chunk = 512
    for (let i = 0; i < approved.length; i += chunk) {
      tests.push('t.id NOT IN (?)')
      values.push(approved.slice(i, i + chunk))
    }
    result = await ticketResults(db, search, format, tests, values,
      { indexed: unrestricted, excluded: approved.length })
  }
  if (search.includeApproval && result.rows) {
    for (const row of result.rows) {
      row.customerApproval = positive ? 'approved' : waiting.has(row.id) ? 'waiting' : 'not-approved'
    }
    // An invitation can become a match even while the Approved list is empty.
    if (waiting.size) result.refreshPending = true
  }
  return result
}

// mysql2's query formatter binds arrays as escaped value lists. Keep the
// prepared path for all other searches.
function ticketQuery(db, sql, values) {
  return values.some(Array.isArray) ? db.query(sql, values) : db.execute(sql, values)
}

function ticketSource(search) {
  // Free-text searches need fields outside the date index. Reading that
  // index in order and fetching every ticket separately doubles the work.
  return search.term || search.name || search.mobile ? 'tickets t USE INDEX (PRIMARY)' : 'tickets t'
}

async function ticketResults(db, search, format, tests, values, {
  verifiedTotal, indexed = tests.length === 1 && values.length === 0, excluded = 0,
} = {}) {
  const where = 'WHERE ' + tests.join(' AND ')
  if (search.paged) {
    const page = await readTicketPage(db, search, tests, values, ticketFields)
    return { ...page, rows: page.rows.map(format) }
  }
  const order = orderBy(ticketOrder(search.sort))
  const ordered = `FROM ${ticketSource(search)} ${where} ORDER BY ${order}`
  if (search.expanded) {
    const [keys] = await ticketQuery(db, 'SELECT t.id ' + ordered, values)
    return keys.map((row) => row.id)
  }
  const size = search.requestTypes ? recordPageSize : ticketBatchSize
  const offset = ((search.batch ?? 1) - 1) * size
  // For the common unfiltered register, let the page seek directly into
  // the date index. A window count would materialize all matching keys.
  // Keep the single-pass count for searches that must scan ticket text.
  const count = indexed || verifiedTotal !== undefined ? '' : ', COUNT(*) OVER () AS matches'
  async function read(connection) {
    const [rows] = await ticketQuery(connection,
      `SELECT ${ticketFields}${count ? ', p.matches' : ''} FROM (
         SELECT t.id AS job${count} ${ordered} LIMIT ${size} OFFSET ${offset}
       ) p JOIN tickets t ON t.id = p.job ORDER BY ${order}`,
      values,
    )
    let total = rows.length ? verifiedTotal ?? rows[0].matches : 0
    if (indexed && rows.length) {
      if (rows.length < size) total = offset + rows.length
      else {
        const [[row]] = await connection.execute('SELECT COUNT(*) AS total FROM tickets WHERE archivedAt IS NULL')
        total = row.total - excluded
      }
    }
    return { rows: rows.map(({ matches, ...ticket }) => format(ticket)), total }
  }
  return indexed ? transaction(db, read) : read(db)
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
    const [batch] = await ticketQuery(db,
      `SELECT ${columns}, p.* FROM (
         SELECT t.id AS job, ${keys.join(', ')} FROM ${ticketSource(options)} ${where} ${seek}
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
    const [[count]] = await ticketQuery(db,
      `SELECT COUNT(*) AS total FROM ${ticketSource(options)} ${where}`,
      values,
    )
    total = count.total
  }
  return { rows, total, next }
}
