import { boundedPool, handleFailure, lifecycle, streamRows } from './runtime.js'
import { createHash, randomBytes } from 'node:crypto'
import express from 'express'
import mysql from 'mysql2/promise'
import {
  customerWrite,
  deleteCustomerHistory,
  deletionHistory,
  duplicateCustomer,
  existingCustomerIds,
  insertCustomers,
  protectAmbiguousHistory,
} from './customerLookup.js'
import { searchCustomers, searchTickets, ticketHistory, ticketPage } from './search.js'
import {
  allowsTicketApproval,
  mobileError,
  promiseError,
  validCustomerMobile,
  recordPageSize,
  ticketAmountFields,
  ticketAmountPattern,
  ticketSearchFilters,
  validOptions,
} from '../shared/recordOptions.mjs'
import {
  activityCursor,
  customerActivity,
  customerPage,
  dashboardRows,
  ticketRows,
  ticketTimestamp,
} from './readModels.js'
import { registerCatalog } from './products/master.js'
import { resolveTicketProducts, saveTicket, ticketProducts } from './products/tickets.js'
import { registerQuotations } from './quotations.js'
import { registerReports } from './reportRoutes.js'
import {
  creationKey,
  customerHistoryPage,
  customerVersion,
  signatureCustomer,
  generation,
  ticketVersion,
  transaction,
} from './recordVersions.js'
import { tasksCalendar } from './tc/routes.mjs'
import { teamAccess } from './tc/team.mjs'

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, PORT } = process.env
if (process.env.ITECH_ISOLATED_TEST === '1' &&
    (DB_HOST !== '127.0.0.1' || DB_NAME !== 'synthetic' || DB_USER !== 'test_host' ||
      !Number(DB_PORT) || Number(DB_PORT) === 3306 || [3001, 5173].includes(Number(PORT)))) {
  throw Error('An isolated test must use the disposable database and private listeners.')
}
function createPool(config) {
  return boundedPool(mysql.createPool({
    ...config,
    queueLimit: 25,
    connectTimeout: 3000,
  }))
}
const db = createPool({
  host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD,
  database: DB_NAME, dateStrings: true, charset: 'utf8mb4', connectionLimit: 5,
})
let signatures
if (process.env.SIGNING_ENABLED === 'true') {
  try {
    const { startSigning } = await import('./signing/start.js')
    signatures = await startSigning(db, process.env)
  } catch {
    console.warn('Temporary signing unavailable. Check the signing origin and port.')
  }
}
const app = express()
app.disable('x-powered-by')
const runtime = lifecycle()
app.use(runtime.track)
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)
      || (req.headers.origin && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.origin))
      || (req.method !== 'GET' && !req.is('application/json'))) {
    return res.status(403).json({ error: 'Only local JSON requests are allowed.' })
  }
  next()
})
const teamPool = process.env.TC_DB_USER
  ? createPool({
      host: DB_HOST,
      port: Number(DB_PORT),
      database: DB_NAME,
      user: process.env.TC_DB_USER,
      password: process.env.TC_DB_PASSWORD,
      charset: 'utf8mb4',
      connectionLimit: 5,
    })
  : db
const team = teamAccess({
  pool: teamPool,
  port: PORT,
  enabled: () => (process.env.TC_ENABLED ?? 'true') === 'true',
})
app.use('/api/tc', tasksCalendar(team))

app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1')
    res.json({ status: 'ok' })
  } catch {
    res.status(503).json({ status: 'unavailable' })
  }
})

// The Worker exposes only /health publicly. Readiness stays on the staff side.
app.get('/api/ready', async (req, res) => {
  try {
    if (await signatures?.ready?.()) {
      await db.query({
        sql: `SELECT t.createdAt, t.editVersion, t.legacyDisputed, t.createRequestId, t.createPayloadHash,
                   s.creationKey, s.originalSummary, r.updatedAt FROM tickets t
              LEFT JOIN ticket_signatures s ON s.ticketId = t.id
              LEFT JOIN service_reports r ON r.ticketId = t.id LIMIT 0`,
        timeout: 3000,
      })
      return res.json({ status: 'ready' })
    }
  } catch {
    // Do not expose file paths, network configuration or database errors.
  }
  res.status(503).json({ status: 'unavailable' })
})

if (signatures) {
  app.locals.prepareAgreement = async (data, saveOnEmail = false) => {
    const values = ticket(data)
    check(allowsTicketApproval(values.requestType), 'Ticket approval is only available for On-Call Service.', 409)
    if (saveOnEmail) {
      // Save the ordinary unsigned ticket and its products before offering a link.
      const lines = await saveTicket(db, values, data, null, {
        check, read, directoryCustomer, authorizeCreation: () => null,
      })
      const savedTicket = { id: values.id, version: ticketVersion(values), generation: generation(values) }
      return { values, lines, savedTicket }
    }
    const lines = await resolveTicketProducts(db, values, data, { check, read })
    return { values, lines }
  }
  app.use('/api/signatures', signatures)
}

app.post('/api/customers/import', express.json({ limit: '5mb' }), importCustomers)
// A device submission includes the reviewed copy and bounded signature strokes.
app.patch('/api/tickets/:id/report', express.json({ limit: '512kb', inflate: false }))
app.use(express.json({ limit: '128kb' }))

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, publicMessage: message })
}

function fieldLabel(key) {
  return key === 'address' ? 'address details' : key
}

function read(data, key, max = 255, message) {
  const value = data?.[key] ?? ''
  const label = fieldLabel(key)
  check(
    typeof value === 'string' && value.trim().length <= max,
    message ?? 'Invalid ' + label + ' (maximum ' + max + ' characters).',
  )
  return value.trim()
}

function jobNumber(data, previous) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a record.')
  const number = read(data, 'id', 100) || previous
  check(number !== '.' && number !== '..', 'Invalid record number.')
  return number || 'JOB-' + randomBytes(6).toString('hex').toUpperCase()
}

function choice(value, options, message) {
  check(options.includes(value), message ?? 'Choose one of ' + options.join(', ') + '.')
  return value
}

function timestamp(value) {
  check(typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(value)
    && Number.isFinite(Date.parse(value + 'Z'))
    && new Date(value + 'Z').toISOString().slice(0, 16) === value, 'Enter a valid date and time.')
  return value.replace('T', ' ')
}

function customer(data) {
  const email = read(data, 'email', 320)
  check(!email || /^[^\s@]+@[^\s@]+$/.test(email), 'Enter a valid email address.')
  return { email, address: read(data, 'address', 12000) }
}

const customerTypes = ['Company', 'Individual']

function ticketCustomer(data) {
  return {
    customer: read(data, 'customer'),
    name: read(data, 'name'),
    type: choice(read(data, 'type') || 'Company', customerTypes),
    contact: read(data, 'contact'),
    mobile: read(data, 'mobile', 50),
    ...customer(data),
  }
}

function generatedCustomerId(data) {
  // Keep the same field order used by earlier imports.
  const identity = {
    customer: '',
    name: data.name,
    type: 'Company',
    contact: data.contact,
    mobile: data.mobile,
    email: data.email,
    address: data.address,
    whatsapp: data.whatsapp,
  }
  if (data.gst) identity.gst = data.gst
  const hash = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  return 'CUST-' + hash.slice(0, 20).toUpperCase()
}

function directoryCustomer(data, index) {
  try {
    check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a customer record.')
    const row = {
      ...ticketCustomer(data),
      whatsapp: read(data, 'whatsapp', 50),
      gst: read(data, 'gst', 50),
    }
    for (const [field, value] of Object.entries(data)) {
      check(Object.hasOwn(row, field), 'Unexpected customer field.')
      check(typeof value === 'string' && value.isWellFormed(), 'Invalid text in ' + fieldLabel(field) + '.')
    }
    check(validCustomerMobile(row.mobile), mobileError)
    const hasDetails = Object.keys(row).some(field => field !== 'type' && row[field])
    check(hasDetails, 'Enter a customer ID, name or contact details.')
    row.customer ||= generatedCustomerId(row)
    return row
  } catch (error) {
    if (error.publicMessage) error.publicMessage = 'Customer row ' + (index + 1) + '. ' + error.publicMessage
    throw error
  }
}

function currentRequestType(value) {
  if (value === 'New project / Installation') return 'Project'
  if (value === 'Service request / Calls') return 'Service request'
  return value
}

function ticketTime(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(value), 'Invalid ticket time.')
  return timestamp(value.slice(0, 16))
}

// Times are validated UTC minutes. Older edits can omit the stored promise.
function checkPromise(values, previous) {
  const oldCall = previous?.date.slice(0, 16)
  const oldPromise = previous?.promisedAt?.slice(0, 16)
  const promise = values.promisedAt === undefined ? oldPromise : values.promisedAt
  if (!promise || (values.date === oldCall && promise === oldPromise)) return
  check(promise >= values.date, promiseError)
}

function ticketAmounts(data) {
  const amounts = {}
  for (const [key, label] of ticketAmountFields) {
    // Omitted fields from older clients must not clear existing amounts.
    if (data[key] === undefined) continue
    const value = read(data, key, 13)
    check(!value || ticketAmountPattern.test(value), 'Invalid amount for ' + label + '.')
    amounts[key] = value ? Number(value).toFixed(2) : null
  }
  return amounts
}

// Bind the request to the original draft, before assigning the job number or default dates.
function creationFields(data) {
  if (data.requestId === undefined) return {}
  const requestId = read(data, 'requestId', 36)
  check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId), 'Invalid request ID.')
  return {
    createRequestId: requestId,
    createPayloadHash: createHash('sha256').update(JSON.stringify(data)).digest(),
  }
}

function ticket(data, previousId) {
  const id = jobNumber(data, previousId)
  const requestType = choice(currentRequestType(read(data, 'requestType')) || 'Service request', [
    'Service request',
    'Product sales',
    'Project',
    'AMC',
    'Warranty',
  ])
  const salesError = requestType === 'Product sales'
    ? 'Invalid Sales details. Please review the ticket and try again.'
    : undefined
  const category = read(data, 'serviceCategory', 255, salesError)
  const date = read(data, 'date', 30)
    || new Date().toISOString().slice(0, 16) + ':00.000Z'
  const details = ticketCustomer(data)
  // Omit hidden GST and leave existing values intact for older edit clients.
  if (details.type === 'Company' && data.gst !== undefined) {
    details.gst = read(data, 'gst', 50)
  }
  if (previousId && data.type === undefined) delete details.type

  const values = {
    id, ...details,
    ...(!previousId && creationFields(data)),
    ...ticketAmounts(data),
    date: ticketTime(date),
    ...(data.promisedAt !== undefined && {
      promisedAt: data.promisedAt === null ? null : ticketTime(data.promisedAt),
    }),
    department: read(data, 'department'),
    priority: choice(read(data, 'priority') || 'Normal', ['Normal', 'High']),
    requestType,
    serviceCategory: ['Service request', 'Product sales'].includes(requestType) && category
      ? choice(category, ['Software', 'Hardware', 'None'], salesError)
      : null,
    product: read(data, 'product'),
    brand: read(data, 'brand'),
    model: read(data, 'model'),
    issue: read(data, 'issue', 12000, salesError),
    historyKey: read(data, 'historyKey', 4096) || null,
  }
  if (!previousId) checkPromise(values)
  return values
}

function formatTicket(row) {
  const result = { ...row }
  delete result.createRequestId
  delete result.createPayloadHash
  delete result.legacyDisputed
  if (Object.hasOwn(row, 'editVersion')) result.editVersion = ticketVersion(row)
  return {
    ...result,
    requestType: currentRequestType(row.requestType),
    date: ticketTimestamp(row.date),
    ...(row.promisedAt && { promisedAt: ticketTimestamp(row.promisedAt) }),
  }
}

registerCatalog(app, db, { check, read, checkVersion })
registerQuotations(app, db, { check, read, checkVersion })

app.get('/api/tickets', async (req, res) => {
  if (req.query.view === 'dashboard') {
    const zone = read(req.query, 'zone', 100)
    return res.json(await dashboardRows(db, zone))
  }
  if (req.query.view === 'filters') {
    const [rows] = await db.query(
      'SELECT DISTINCT status, CONVERT(department USING utf8mb4) COLLATE utf8mb4_bin AS department, requestType FROM tickets',
    )
    return res.json(rows.map(row => ({
      ...row,
      requestType: currentRequestType(row.requestType),
    })))
  }
  await ticketRows(db, req.query.view, formatTicket, res)
})

function searchFields(body) {
  const mobile = read(body, 'mobile', 12000)
  check(!mobile || /^\d+$/.test(mobile), 'Invalid search number.')
  return {
    term: read(body, 'term', 12000).toLowerCase(),
    name: read(body, 'name', 12000).toLowerCase(),
    mobile,
  }
}

function displayOptions(module, body = {}) {
  check(body && validOptions(module, body), 'Invalid sort or filter.')
  const { sort, statuses, priorities, paged = false, before } = body
  check(typeof paged === 'boolean' && !(paged && body.expanded), 'Invalid paging mode.')
  const options = { sort, statuses, priorities, paged }
  if (paged && module !== 'customers' && before != null) {
    options.cursor = activityCursor(before, sort)
    check(options.cursor, 'Invalid cursor.')
  }
  return options
}

// Keep search terms, job numbers and customer details out of URLs.
app.post('/api/customers/search', async (req, res) => {
  if (req.body?.presence === true) {
    const [rows] = await db.query('SELECT 1 FROM customers LIMIT 1')
    return res.json({ rows: [], hasCustomers: Boolean(rows.length), total: 0, next: null })
  }
  const { before, history } = req.body ?? {}
  const options = displayOptions('customers', req.body)
  const serial = value => Number.isInteger(value) && value > 0 && value < 2 ** 32
  if (before != null) {
    if (options.sort === 'az' || options.sort === 'za') {
      check(Array.isArray(before) && before.length === 3 && [0, 1].includes(before[0]) &&
        typeof before[1] === 'string' && before[1].length <= 510 && serial(before[2]), 'Invalid cursor.')
    } else check(serial(before), 'Invalid cursor.')
  }
  const search = { ...searchFields(req.body), ...options }
  if (history === true && req.body.customerType !== undefined) {
    search.customerType = choice(req.body.customerType, ['', ...customerTypes])
  }
  if (search.paged && history === true && !search.sort && !search.customerType &&
      !search.term && !search.name && !search.mobile) {
    return res.json(customerHistoryPage(await customerPage(db, before ?? 4294967296, recordPageSize)))
  }
  const page = await searchCustomers(db, search, before, history === true)
  res.json(history === true || req.body?.forTicket === true ? customerHistoryPage(page) : page)
})

app.post('/api/tickets/search', async (req, res) => {
  const search = { ...searchFields(req.body), ...displayOptions('tickets', req.body) }
  for (const key of ['requestTypes', 'approvals']) {
    const selected = req.body[key]
    if (selected === undefined) continue
    const choices = ticketSearchFilters[key]
    check(search.paged && Array.isArray(selected) && selected.length <= choices.length &&
      selected.every(value => choices.includes(value)), 'Invalid ticket filter.')
    search[key] = [...new Set(selected)]
  }
  search.expanded = req.body?.expanded === true
  for (const key of ['department', 'status', 'requestType', 'groupStatus']) {
    search[key] = read(req.body, key)
  }
  for (const key of ['from', 'until']) {
    if (req.body?.[key]) search[key] = timestamp(req.body[key])
  }
  const result = await searchTickets(db, search, formatTicket, res)
  if (result !== undefined) res.json(result)
})

app.post('/api/tickets/page', async (req, res) => {
  const ids = req.body?.ids
  check(Array.isArray(ids) && ids.length <= 60 &&
    ids.every(id => typeof id === 'string' && id.length <= 100), 'Invalid ticket page.')
  res.json(await ticketPage(db, ids, formatTicket))
})

app.post('/api/tickets/history', async (req, res) => {
  const key = read(req.body, 'key', 4096)
  check(key, 'Invalid history key.')
  const options = displayOptions('activity', req.body)
  const result = await ticketHistory(db, key, options)
  const rows = (options.paged ? result.rows : result)
    .map(row => ({ ...row, date: ticketTimestamp(row.date) }))
  res.json(options.paged ? { ...result, rows } : rows)
})

app.get('/api/tickets/:id', async (req, res) => {
  const query = req.query.view === 'history'
    ? `SELECT t.*, s.customerHash, s.strokes, s.creationKey, s.originalSummary, s.summaryHash FROM tickets t
         LEFT JOIN ticket_signatures s ON s.ticketId = t.id WHERE t.id = ?`
    : 'SELECT * FROM tickets WHERE id = ?'
  const [[record]] = await db.execute(query, [req.params.id])
  check(record, 'Ticket no longer exists. Refresh the page.', 404)
  const { customerHash, strokes, originalSummary, summaryHash, creationKey: key, ...row } = record
  if (key !== undefined) row.generation = generation(record)
  if (customerHash?.equals(signatureCustomer(row))) {
    if (originalSummary) {
      const summary = typeof originalSummary === 'string' ? JSON.parse(originalSummary) : originalSummary
      if (summaryHash.equals(createHash('sha256').update(JSON.stringify(summary)).digest())) {
        row.originalSummary = summary
      }
    }
    row.creationSignature = typeof strokes === 'string' ? JSON.parse(strokes) : strokes
  } else if (customerHash) {
    // A prior customer's signature must never be disclosed or overwritten.
    row.approvalUnavailable = true
  } else if (req.query.view === 'history') {
    const reason = signatures?.savedCorrection?.(row)
    if (reason) row.approvalCorrection = reason
  }
  const products = await ticketProducts(db, row)
  if (products.length) row.products = products
  res.json(formatTicket(row))
})

app.post('/api/tickets/outcome', async (req, res) => {
  const agreement = req.body?.agreement
  check(typeof agreement === 'string' && /^[\w-]{43}$/.test(agreement), 'Invalid acknowledgement.')
  const [[row]] = await db.execute(
    'SELECT ticketId FROM ticket_signatures WHERE creationKey = ?',
    [creationKey(agreement)],
  )
  res.json({ ticketId: row?.ticketId ?? null })
})

app.post('/api/tickets', async (req, res) => {
  check(req.body && typeof req.body === 'object' && !Array.isArray(req.body), 'Expected a ticket.')
  const { agreement, ...draft } = req.body
  const values = ticket(draft)
  const invalid = 'Customer approval is invalid or expired. Request a new signature.'
  if (agreement !== undefined) {
    check(signatures, 'Customer signing is unavailable. Contact the administrator.', 503)
    check(allowsTicketApproval(values.requestType) && typeof agreement === 'string', invalid, 403)
  }
  const validation = {
    check,
    read,
    directoryCustomer,
    authorizeCreation(lines) {
      if (agreement === undefined) return null
      const signature = signatures.reserveAgreement(agreement, draft, lines)
      check(signature, invalid, 403)
      return {
        ...signature,
        customerHash: signatureCustomer(values),
        creationKey: creationKey(agreement),
      }
    },
  }
  try {
    await saveTicket(db, values, draft, null, validation)
  } catch (error) {
    // The unique index arbitrates concurrent retries. Read only after rollback.
    if (error.code !== 'ER_DUP_ENTRY' || !values.createRequestId || agreement !== undefined) throw error
    const [[saved]] = await db.execute(
      'SELECT * FROM tickets WHERE createRequestId = ?', [values.createRequestId],
    )
    if (!saved) throw error
    check(
      saved.createPayloadHash && values.createPayloadHash.equals(saved.createPayloadHash),
      'This draft has already been saved. Check ticket history before creating another ticket.',
      409,
    )
    return res.json(formatTicket(saved))
  }
  res.status(201).json(formatTicket({ ...values, status: 'New' }))
})

app.put('/api/tickets/:id', async (req, res) => {
  const values = ticket(req.body, req.params.id)
  await saveTicket(db, values, req.body, req.params.id, {
    check, read,
    checkTicket(row) {
      checkTicket(req, row)
      checkPromise(values, row)
    },
  })
  res.json(formatTicket(values))
})

const missingTicket = 'Ticket no longer exists. Refresh the page.'

function checkVersion(req, version, message) {
  const expected = req.get('X-Record-Version')
  check(expected, 'Refresh the page and reopen the record before saving.', 428)
  check(expected === version, message, 409)
}

registerReports(app, db, { check, checkVersion, missingTicket, signatures })

app.get('/api/customers', async (req, res) => {
  if (req.query.view === 'page') {
    const { before } = req.query
    check(before === undefined || (typeof before === 'string' &&
      /^[1-9]\d{0,9}$/.test(before) && Number(before) <= 4294967295), 'Invalid cursor.')
    return res.json(customerHistoryPage(await customerPage(db, Number(before ?? 4294967296))))
  }
  await streamRows(db, res, 'SELECT * FROM customers ORDER BY serial DESC', [], row => row)
})

app.param('serial', (req, res, next, serial) => {
  check(/^[1-9]\d{0,9}$/.test(serial), 'Invalid customer number.')
  next()
})

async function updateCustomer(serial, changes, connection = db) {
  const [result] = await connection.query(
    'UPDATE customers SET ? WHERE serial = ?',
    [changes, serial],
  )
  check(result.affectedRows, 'Customer no longer exists. Refresh the page.', 404)
}

app.put('/api/customers/:serial', async (req, res) => {
  const data = req.body
  const fields = ['name', 'contact', 'mobile', 'email', 'address']
  if (data?.type !== undefined) fields.push('type')
  if (data?.type !== 'Individual' || data.gst !== undefined) fields.push('gst')
  check(
    data && Object.keys(data).length === fields.length &&
      fields.every(key => typeof data[key] === 'string' && data[key].isWellFormed()),
    'Send only customer details. Use empty text for blank fields.',
  )
  const details = {
    name: read(data, 'name'),
    contact: read(data, 'contact'),
    mobile: read(data, 'mobile', 50),
    ...customer(data),
  }
  // Leave the saved GST untouched while the field is hidden.
  if (data.type !== 'Individual') details.gst = read(data, 'gst', 50)
  check(Object.values(details).some(Boolean), 'Enter at least one customer detail.')
  if (data.type !== undefined) details.type = choice(data.type, customerTypes)
  await customerWrite(db, async connection => {
    const [[row]] = await connection.execute(
      'SELECT * FROM customers WHERE serial = ? FOR UPDATE',
      [req.params.serial],
    )
    check(row, 'Customer no longer exists. Refresh the page.', 404)
    checkVersion(req, customerVersion(row), 'Customer changed. Refresh the page and reopen the customer.')
    if (details.mobile !== row.mobile) check(validCustomerMobile(details.mobile), mobileError)
    const duplicate = await duplicateCustomer(connection, row, details, generatedCustomerId)
    check(
      !duplicate,
      'This customer already exists. New Ticket search also finds customers hidden from history.',
      409,
    )
    await protectAmbiguousHistory(connection, { serial: req.params.serial })
    await updateCustomer(req.params.serial, details, connection)
  })
  res.json(details)
})

const deletionChanged = 'Customer or history changed. Close this dialog and review the latest details before deleting.'

async function customerDeletion(connection, serial, lock = false) {
  const [[row]] = await connection.execute(
    'SELECT * FROM customers WHERE serial = ?' + (lock ? ' FOR UPDATE' : ''),
    [serial],
  )
  check(row, 'Customer no longer exists. Refresh the page.', 404)
  const editVersion = customerVersion(row)
  const history = await deletionHistory(connection, serial, lock)
  const deleteVersion = createHash('sha256')
    .update(JSON.stringify([editVersion, row.hiddenFromHistory, row.whatsapp, history]))
    .digest('hex')
  return { editVersion, deleteVersion, history }
}

app.get('/api/customers/:serial/deletion', async (req, res) => {
  const { editVersion, deleteVersion } = await transaction(db, connection =>
    customerDeletion(connection, req.params.serial))
  res.set('Cache-Control', 'no-store').json({ editVersion, deleteVersion })
})

app.delete('/api/customers/:serial', async (req, res) => {
  const { serial } = req.params
  await transaction(db, async connection => {
    await protectAmbiguousHistory(connection, { serial })
    // Older clients explicitly promise to keep tickets. Only a versioned confirmation opts in.
    if (req.body?.deleteHistory === true) {
      const { deleteVersion, history } = await customerDeletion(connection, serial, true)
      checkVersion(req, deleteVersion, deletionChanged)
      const deleted = await deleteCustomerHistory(connection, serial, history)
      check(deleted === history.length, deletionChanged, 409)
    }
    const [result] = await connection.execute('DELETE FROM customers WHERE serial = ?', [serial])
    check(result.affectedRows, 'Customer no longer exists. Refresh the page.', 404)
  })
  res.status(204).end()
})

app.patch('/api/customers/:serial/history', async (req, res) => {
  const hiddenFromHistory = req.body?.hiddenFromHistory
  check(
    typeof hiddenFromHistory === 'boolean' && Object.keys(req.body).length === 1,
    'Specify whether to hide this customer from history.',
  )
  await updateCustomer(req.params.serial, { hiddenFromHistory })
  res.json({ hiddenFromHistory })
})

app.get('/api/customers/:serial/history', async (req, res) => {
  const paged = req.query.view === 'page'
  const cursor = paged && activityCursor(req.query.before)
  check(!paged || req.query.before === undefined || cursor, 'Invalid cursor.')
  res.json(await customerActivity(db, req.params.serial, paged, cursor))
})

app.post('/api/customers/:serial/history', async (req, res) => {
  const options = displayOptions('activity', req.body)
  const before = req.body?.before
  const cursor = options.cursor ?? (before == null ? null : activityCursor(before, options.sort))
  check(before == null || cursor, 'Invalid cursor.')
  res.json(await customerActivity(db, req.params.serial, true, cursor, options))
})

async function importCustomers(req, res) {
  const customers = req.body?.customers
  check(
    Array.isArray(customers) && customers.length >= 1 && customers.length <= 5000,
    'Send between 1 and 5,000 customers per import.',
  )
  const rows = customers.map(directoryCustomer)
  const imported = await customerWrite(db, async connection => {
    // Preserve workbook order and avoid spending serial numbers on known IDs.
    const seen = await existingCustomerIds(connection, rows, generatedCustomerId)
    return insertCustomers(connection, rows, seen)
  })
  res.json({ imported, skipped: rows.length - imported })
}

function checkTicket(req, row) {
  checkVersion(req, ticketVersion(row), 'Ticket changed. Reopen it and review the latest details.')
}

function changeTicket(req, write) {
  return transaction(db, async connection => {
    const [[row]] = await connection.execute(
      'SELECT id, createdAt, editVersion FROM tickets WHERE id = ? FOR UPDATE',
      [req.params.id],
    )
    check(row, missingTicket, 404)
    checkTicket(req, row)
    await write(connection, row.id)
  })
}

app.patch('/api/tickets/:id', async (req, res) => {
  const status = choice(req.body?.status, ['Completed', 'Pending'])
  const changes = { status }
  if (status === 'Completed' && req.body.feedback !== undefined) {
    changes.feedback = read(req.body, 'feedback', 12000)
  }
  changes.editVersion = randomBytes(16).toString('hex')
  await changeTicket(req, (connection, id) =>
    connection.query('UPDATE tickets SET ? WHERE id = ?', [changes, id]))
  res.json(changes)
})

app.delete('/api/tickets/:id', async (req, res) => {
  await changeTicket(req, (connection, id) =>
    connection.execute('DELETE FROM tickets WHERE id = ?', [id]))
  res.status(204).end()
})

app.use(handleFailure)

await db.query('SELECT 1')
const server = app.listen(Number(PORT), '127.0.0.1', () => console.log('Local API listening on port ' + PORT))
function shutdown() {
  runtime.stop(server, signatures, [db, teamPool]).catch(() => {
    console.error('Shutdown failed.')
    process.exitCode = 1
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
if (process.send) {
  process.on('message', message => {
    if (message === 'shutdown') {
      process.disconnect()
      shutdown()
    }
  })
}
