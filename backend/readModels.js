import { legacyTicketMatch } from './customerLookup.js'
import { currentAmcs } from './amcCoverage.js'
import { customerActivitySize, recordPageSize } from '../shared/recordOptions.mjs'
import { orderBy, seekAfter, ticketFilters, ticketOrder, ticketStatusSql } from './recordOrder.js'

const pageSize = 64

// Keep a representative instant for each bucket so the browser can apply
// its existing local fiscal years and inclusive date boundaries unchanged.
export async function dashboardRows(db, zone) {
  // Named zones require optional MySQL time zone tables. Without them, group
  // by UTC minute rather than assuming today's offset throughout a DST year.
  const local =
    zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta'
      ? "IF(date >= '1946-01-01', DATE(date + INTERVAL 330 MINUTE), NULL)"
      : zone === 'UTC'
        ? 'DATE(date)'
        : "IF(YEAR(date) BETWEEN 1971 AND 2037, DATE(CONVERT_TZ(date, '+00:00', ?)), NULL)"
  const [rows] = await db.execute(
    `SELECT MIN(date) AS date, ${ticketStatusSql} AS status, COUNT(*) AS weight
       FROM tickets t WHERE t.archivedAt IS NULL
      GROUP BY ${ticketStatusSql}, COALESCE(${local}, DATE_FORMAT(date, '%Y-%m-%d %H:%i'))`,
    local.includes('?') ? [zone] : [],
  )
  return rows.map((row) => ({ ...row, date: ticketTimestamp(row.date) }))
}

// Leave legacy collection reads unchanged for earlier clients.
export async function ticketRows(db, view, format) {
  if (view === 'summary') {
    // Keep UTC timestamps so fiscal, custom and month boundaries use the browser's zone.
    const [rows] = await db.query(`SELECT date, ${ticketStatusSql} AS status FROM tickets t WHERE t.archivedAt IS NULL`)
    return rows.map(({ date, status }) => ({ date: ticketTimestamp(date), status }))
  }
  const fields =
    view === 'list'
      ? 'id, customer, name, mobile, email, historyKey, department, priority, requestType, issue, date, status'
      : '*'
  const [rows] = await db.query(`SELECT ${fields} FROM tickets WHERE archivedAt IS NULL ORDER BY createdAt DESC`)
  return (view === 'list' ? rows : await currentAmcs(db, rows)).map(format)
}

export function ticketTimestamp(date) {
  return date.slice(0, 16).replace(' ', 'T') + ':00.000Z'
}

export async function customerPage(db, before, size = pageSize) {
  const [rows] = await db.execute(
    `SELECT serial, customer, type, name, contact, mobile, email, gst, address, whatsapp
       FROM customers WHERE archivedAt IS NULL AND hiddenFromHistory = 0 AND serial < ?
       ORDER BY serial DESC LIMIT ?`,
    [before, size + 1],
  )
  const more = rows.length > size
  if (more) rows.pop()
  let total
  if (before === 4294967296) {
    if (more) {
      const [[result]] = await db.query(
        'SELECT COUNT(*) AS total FROM customers WHERE archivedAt IS NULL AND hiddenFromHistory = 0',
      )
      total = result.total
    } else total = rows.length
  }
  return { rows, total, next: more ? rows.at(-1).serial : null }
}

const matchCustomer = `FROM customers c JOIN tickets t
  ON t.customer = BINARY c.customer
  OR (t.customer = '' AND ${legacyTicketMatch('c')})
  WHERE c.serial = ? AND t.archivedAt IS NULL`

export async function customerActivity(db, serial, paged, cursor, options = {}) {
  const size = options.paged ? recordPageSize : pageSize
  const params = [serial]
  const bind = value => {
    params.push(value)
    return '?'
  }
  const fields = ticketOrder(options.sort, true)
  const tests = ticketFilters(options, bind)
  if (cursor) tests.push(seekAfter(fields, cursor, bind))
  if (options.batch) {
    const limit = customerActivitySize
    const order = orderBy(fields)
    const [rows] = await db.execute(
      `SELECT t.id AS reference, t.date AS occurred, t.issue AS description, ${ticketStatusSql} AS status, p.matches
       FROM (SELECT t.id AS job, COUNT(*) OVER () AS matches
         ${matchCustomer} ${tests.map(test => 'AND ' + test).join(' ')}
         ORDER BY ${order} LIMIT ${limit} OFFSET ${(options.batch - 1) * limit}
       ) p JOIN tickets t ON t.id = p.job ORDER BY ${order}`, params)
    return {
      total: rows[0]?.matches ?? 0,
      rows: rows.map(({ reference, occurred, description, status }) => ({
        reference, occurred: occurred.replace(' ', 'T') + 'Z', description, status,
      })),
    }
  }
  const keys = fields.map(([column], i) => `(${column}) AS k${i}`)
  const [data] = await db.execute(
    `SELECT t.id AS reference, t.date AS occurred, t.issue AS description,
            ${ticketStatusSql} AS status, ${keys.join(', ')}
       ${matchCustomer} ${tests.map(test => 'AND ' + test).join(' ')}
       ORDER BY ${paged ? orderBy(fields) : 't.date DESC, t.createdAt DESC'}
       ${paged ? 'LIMIT ' + (size + 1) : ''}`,
    params,
  )
  const more = paged && data.length > size
  if (more) data.pop()
  const rows = data.map(({ reference, occurred, description, status }) => ({
    reference, occurred: occurred.replace(' ', 'T') + 'Z', description, status,
  }))
  if (!paged) return rows
  const next = more
    ? Buffer.from(JSON.stringify(fields.map((_, i) => data.at(-1)['k' + i]))).toString('base64url')
    : null
  return { rows, next }
}

export function activityCursor(value, sort) {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const data = JSON.parse(Buffer.from(value, 'base64url').toString())
    const fields = ticketOrder(sort, true)
    if (!Array.isArray(data) || data.length !== fields.length) return null
    const date = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?$/
    const valid = fields.every(([column], index) => {
      const key = data[index]
      if (column === 'LOWER(TRIM(t.name))') return typeof key === 'string' && key.length <= 510
      if (column === 't.id') return typeof key === 'string' && key.length <= 200
      if (column === 't.createdAt' && key === null) return true
      if (column === 't.date' || column === 't.createdAt') return typeof key === 'string' && date.test(key)
      return Number.isInteger(key) && key >= 0 && key <= 3
    })
    return valid ? data : null
  } catch {
    return null
  }
}
