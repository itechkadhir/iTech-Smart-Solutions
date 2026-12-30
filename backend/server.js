import { nextTicketPrefix, requestExtras } from './ticketRequests.js'
import { queuedReads } from './queuedReads.js'
import { ticketStatusSql } from './recordOrder.js'
import { isDeepStrictEqual } from 'node:util'
import express from 'express'
import mysql from 'mysql2/promise'
import { registerProtection } from './recordProtection.js'
import { insertCustomers, lockCustomers, planCustomerImport, releaseCustomers } from './customerLookup.js'
import { recentTickets, searchCustomers, searchTickets, ticketSearchBatch, ticketHistory, ticketPage } from './search.js'
import {
  recordPageSize,
  onCallRequest,
  serviceRequests,
  ticketAmountFields,
  ticketAmountPattern,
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
import { customerVersion, ticketVersion, checkVersion, transaction } from './recordVersions.js'
import { registerQuotations } from './quotations.js'
import { resolveTicketProducts, saveTicket, ticketProducts } from './products/tickets.js'
import { sameReportProducts, validateReport } from './serviceReports.js'
import { reportState, signedReport } from './reportSignatures.js'
import { loadEngineer, updateEngineer } from './ticketEngineer.js'
import { addTicketApprovals, approvalDetails } from './signing/ticketApproval.js'
import { currentAmc } from './amcCoverage.js'
import { isAmc, unverifiedAmc } from '../frontend/src/amcCoverage.js'
import { registerReceipts } from './productReceipts.js'
import { registerReportEmail } from './reportEmail.js'
import { createRegistration, prepareLinkedAmc, registerContracts } from './amcContracts.js'
import { registerChallans } from './deliveryChallans.js'
import { tasksCalendar } from './tc/routes.mjs'
import { teamAccess } from './tc/team.mjs'

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, PORT } = process.env
const db = mysql.createPool({
  host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD,
  database: DB_NAME, dateStrings: true, charset: 'utf8mb4', connectionLimit: 5,
})
let signatures
const listeners = []
if (process.env.SIGNING_ENABLED === 'true') {
  try {
    const { startSigning } = await import('./signing/start.js')
    signatures = await startSigning(db, process.env, listeners)
  } catch {
    console.warn('Temporary signing unavailable. Check the signing origin and port.')
  }
}
const app = express()
app.disable('x-powered-by')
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
  ? mysql.createPool({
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

if (signatures) {
  app.locals.prepareAgreement = async (data) => {
    const values = ticket(data)
    check(values.requestType === onCallRequest, 'Customer acknowledgement is only for On-Call Service.')
    const lines = await resolveTicketProducts(db, values, data, { check, read })
    return { values, lines }
  }
  app.use('/api/signatures', signatures)
}

app.post('/api/customers/import', express.json({ limit: '5mb' }), importCustomers)
app.post('/api/products/import', express.json({ limit: '5mb' }))
app.post('/api/services/import', express.json({ limit: '5mb' }))
app.use('/api/quotations', express.json({ limit: '2mb' }))
registerQuotations(app, db, { check, read })
app.use('/api/tickets/:id/report', express.json({ limit: '512kb' }))
app.use('/api/tickets/:id/amc', express.json({ limit: '1mb' }))
app.use('/api/tickets/:id/challan', express.json({ limit: '512kb' }))
app.use('/api/tickets/:id/receipt', express.json({ limit: '512kb' }))
app.post('/api/amc-registrations', express.json({ limit: '1mb' }))
app.use(express.json({ limit: '128kb' }))
registerReceipts(app, db, check, signatures?.warranty)
registerReportEmail(app, db, { check, read })
registerChallans(app, db, check)
registerContracts(app, db, check)

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, publicMessage: message })
}

function read(data, key, max = 255, { preserveWhitespace = false } = {}) {
  const raw = data?.[key] ?? ''
  const value = typeof raw === 'string' && !preserveWhitespace ? raw.trim() : raw
  check(typeof value === 'string' && value.length <= max, 'Invalid ' + key + ' (maximum ' + max + ' characters).')
  return value
}

function jobNumber(data, previous) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a record.')
  const number = read(data, 'id', 100) || previous
  check(number !== '.' && number !== '..', 'Invalid record number.')
  check(number === previous || !/^itss\d{4}-\d{4}\/\d+(se|pr|sa)$/i.test(number),
    'Leave the ticket number blank for automatic numbering.')
  return number || ''
}

function choice(value, options) {
  check(options.includes(value), 'Choose one of ' + options.join(', ') + '.')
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

function directoryCustomer(data, index) {
  try {
    check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a customer record.')
    const value = read(data, 'type').toLowerCase() || 'company'
    const type = customerTypes.find(option => option.toLowerCase() === value)
    check(type, 'Customer type must be Company or Individual.')
    const row = {
      ...ticketCustomer({ ...data, type }),
      whatsapp: read(data, 'whatsapp', 50),
      gst: read(data, 'gst', 50),
    }
    for (const [field, value] of Object.entries(data)) {
      check(Object.hasOwn(row, field), 'Unexpected customer field.')
      check(typeof value === 'string' && value.isWellFormed(), 'Invalid text in ' + field + '.')
    }
    const hasDetails = Object.keys(row).some(field => field !== 'type' && row[field])
    check(hasDetails, 'Enter a customer ID, name or address details.')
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

function ticketAmounts(data, requestType, previousType) {
  const changingType = previousType && currentRequestType(previousType) !== requestType
  const amounts = {}
  for (const [key, label] of ticketAmountFields) {
    // Preserve historical amounts on same-type edits. A change of request
    // type starts with no charges unless staff enter new On-Call amounts.
    if (requestType !== onCallRequest || data[key] === undefined) {
      if (changingType) amounts[key] = null
      continue
    }
    const value = read(data, key, 13)
    check(!value || ticketAmountPattern.test(value), 'Invalid amount for ' + label + '.')
    amounts[key] = value ? Number(value).toFixed(2) : null
  }
  return amounts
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
  const date = read(data, 'date', 30)
    || new Date().toISOString().slice(0, 16) + ':00.000Z'
  const details = ticketCustomer(data)
  // Omit hidden GST and leave existing values intact for older edit clients.
  if (details.type === 'Company' && data.gst !== undefined) {
    details.gst = read(data, 'gst', 50)
  }
  if (previousId && data.type === undefined) delete details.type

  return {
    id, ...details,
    ...(!previousId && requestExtras(data, requestType, check, read)),
    ...(!previousId && ticketAmounts(data, requestType)),
    date: ticketTime(date),
    ...(data.promisedAt !== undefined && {
      promisedAt: data.promisedAt === null ? null : ticketTime(data.promisedAt),
    }),
    department: read(data, 'department'),
    priority: choice(read(data, 'priority') || 'Normal', ['Normal', 'High']),
    requestType,
    product: read(data, 'product'),
    brand: read(data, 'brand'),
    model: read(data, 'model'),
    issue: read(data, 'issue', 12000, {
      preserveWhitespace: requestType === 'Product sales' || requestType === 'Project',
    }),
    historyKey: read(data, 'historyKey', 4096) || null,
  }
}

function formatTicket({ archivedAt, approvalRevision, coverageRevision, ...row }) {
  return {
    ...row,
    ...(row.status === 'New' && { status: 'Pending' }),
    requestType: currentRequestType(row.requestType),
    date: ticketTimestamp(row.date),
    ...(row.promisedAt && { promisedAt: ticketTimestamp(row.promisedAt) }),
  }
}

registerCatalog(app, db, { check, read })

app.get('/api/ticket-number', async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ prefix: await nextTicketPrefix(db) })
})

app.post('/api/amc-references', async (req, res) => {
  const term = read(req.body, 'term', 100)
  const customer = read(req.body, 'customer')
  if (!customer || !term) return res.json([])
  const [rows] = await db.execute(
    `SELECT amcNumber, amcExpiry, amcLinked FROM (
       SELECT amcNumber, MAX(amcExpiry) AS amcExpiry, 0 AS amcLinked FROM tickets t
       WHERE t.archivedAt IS NULL AND t.customer = BINARY ? AND t.requestType = 'AMC'
         AND NOT EXISTS (SELECT 1 FROM amc_contracts c WHERE c.contractNo=t.amcNumber)
       GROUP BY amcNumber
       UNION ALL
       SELECT c.contractNo, JSON_UNQUOTE(JSON_EXTRACT(c.details,'$.expiry')), 1 FROM amc_contracts c
       JOIN tickets t ON t.id=c.ticketId
       WHERE JSON_UNQUOTE(JSON_EXTRACT(c.details,'$.customer.key')) = BINARY ?
         AND t.customer=BINARY JSON_UNQUOTE(JSON_EXTRACT(c.details,'$.customer.key'))
         AND JSON_EXTRACT(c.details,'$.deletedAt') IS NULL
     ) refs WHERE LOCATE(?, amcNumber) > 0
     ORDER BY amcNumber LIMIT 10`, [customer, customer, term],
  )
  res.json(rows)
})

const readDashboard = queuedReads()
const readTicketSearch = queuedReads()
const loadTicketSearch = ticketSearchBatch(db, async (search, source, candidates) => {
  if (!search.approval && !search.includeApproval) return searchTickets(source, search, formatTicket)
  // Keep the page, approval badges and count on one snapshot while customers sign.
  return transaction(source, async connection => {
    const result = await searchTickets(connection, search, formatTicket, candidates)
    if (search.includeApproval && !search.approval && result.rows) await addTicketApprovals(connection, result.rows)
    return result
  })
})

app.get('/api/tickets', async (req, res) => {
  if (req.query.view === 'dashboard') {
    const zone = read(req.query, 'zone', 100)
    const recent = req.query.recent === '4'
    return res.json(await readDashboard([zone, recent], async () => {
      const summary = await dashboardRows(db, zone)
      return recent ? { summary, recent: await recentTickets(db, formatTicket) } : summary
    }))
  }
  if (req.query.view === 'filters') {
    const [rows] = await db.query(
      `SELECT DISTINCT ${ticketStatusSql} AS status,
        CONVERT(department USING utf8mb4) COLLATE utf8mb4_bin AS department, requestType FROM tickets t WHERE t.archivedAt IS NULL`,
    )
    return res.json(rows.map(row => ({
      ...row,
      requestType: currentRequestType(row.requestType),
    })))
  }
  res.json(await ticketRows(db, req.query.view, formatTicket))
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
  if (body.batch !== undefined) {
    check(!paged && before == null && !body.expanded && Number.isSafeInteger(body.batch) &&
      body.batch >= 1 && body.batch <= 100000000, 'Invalid result page.')
    options.batch = body.batch
  }
  if (paged && module !== 'customers' && before != null) {
    options.cursor = activityCursor(before, sort)
    check(options.cursor, 'Invalid cursor.')
  }
  return options
}

// Keep search terms, job numbers and customer details out of URLs.
app.post('/api/customers/search', async (req, res) => {
  if (req.body?.presence === true) {
    const [rows] = await db.query('SELECT 1 FROM customers WHERE archivedAt IS NULL LIMIT 1')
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
  search.register = history === true && req.body.register === true
  if (history === true && req.body.customerType !== undefined) {
    search.customerType = choice(req.body.customerType, ['', ...customerTypes])
  }
  if (search.paged && history === true && !search.sort && !search.customerType &&
      !search.term && !search.name && !search.mobile) {
    return res.json(await customerPage(db, before ?? 4294967296, recordPageSize))
  }
  const result = await searchCustomers(db, search, before, history === true)
  if (search.register) {
    for (const row of result.rows) row.editVersion = customerVersion(row)
  }
  res.json(result)
})

app.post('/api/tickets/search', async (req, res) => {
  const search = { ...searchFields(req.body), ...displayOptions('tickets', req.body) }
  if (req.body?.requestTypes !== undefined) {
    const types = req.body.requestTypes
    check((search.paged || search.batch) && Array.isArray(types) && types.length <= serviceRequests.length &&
      types.every(type => serviceRequests.includes(type)), 'Invalid ticket filter.')
    search.requestTypes = types
  }
  search.expanded = req.body?.expanded === true
  for (const key of ['department', 'status', 'requestType', 'groupStatus']) {
    search[key] = read(req.body, key)
  }
  for (const key of ['from', 'until']) {
    if (req.body?.[key]) search[key] = timestamp(req.body[key])
  }
  search.includeApproval = req.body?.includeApproval === true
  if (req.body?.approvals?.length === 1) search.approval = req.body.approvals[0]
  res.json(await readTicketSearch(search, () => loadTicketSearch(search)))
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
  if (req.body?.selectedId !== undefined) {
    options.selectedId = read(req.body, 'selectedId', 100)
    check(options.batch && options.selectedId, 'Invalid selected ticket.')
  }
  const result = await ticketHistory(db, key, options)
  const rows = (options.paged || options.batch ? result.rows : result)
    .map(row => ({ ...row, date: ticketTimestamp(row.date) }))
  res.json(options.paged || options.batch ? { ...result, rows } : rows)
})

app.get('/api/tickets/:id', async (req, res) => {
  res.json(await transaction(db, async connection => {
    const [[row]] = await connection.execute(
      req.query.view === 'history'
        ? `SELECT t.*, i.ticketKey FROM tickets t LEFT JOIN ticket_identities i ON i.ticketId=t.id
           WHERE t.id=? AND t.archivedAt IS NULL`
        : 'SELECT * FROM tickets WHERE id = ? AND archivedAt IS NULL', [req.params.id],
    )
    check(row, 'Ticket no longer exists. Refresh the page.', 404)
    const products = await ticketProducts(connection, row)
    const current = await currentAmc(connection, row)
    current.editVersion = ticketVersion(current, products)
    if (req.query.view === 'history') {
      Object.assign(current, await approvalDetails(connection, current, products))
      if (serviceRequests.includes(currentRequestType(row.requestType))) {
        current.engineerSignature = await loadEngineer(connection, row, products)
        if (current.engineerSignature && row.requestType === 'AMC') {
          current.signedAmcReference = current.engineerSignature.amcReference ??
            { number: row.amcNumber, expiry: row.amcExpiry }
        }
      }
    }
    if (products.length) current.products = products
    return formatTicket(current)
  }))
})

app.post(['/api/tickets', '/api/amc-registrations'], async (req, res) => {
  const { agreement, registration, submissionId, ...draft } = req.body ?? {}
  const values = ticket(draft)
  // Explicit on insert because earlier databases have a different column default.
  values.status = 'Pending'
  const registering = req.path === '/api/amc-registrations'
  if (registering) check(registration && values.requestType === 'AMC' && values.amcType, 'Choose an AMC type.')
  else check(registration === undefined, 'Use AMC Registration to save a contract.')
  const invalidSignature = 'Customer acknowledgement is invalid or expired. Request a new signature or create the ticket unsigned.'
  if (agreement !== undefined) {
    check(values.requestType === onCallRequest, 'Customer acknowledgement is only for On-Call Service.')
    check(signatures, 'Customer signing is unavailable. Contact the administrator.', 503)
    check(typeof agreement === 'string', invalidSignature, 403)
  }
  const replay = await saveTicket(db, values, draft, null, {
    submission: submissionId === undefined ? null : { id: submissionId, path: req.path, registration, agreement },
    beforeCreate: registering && values.amcType !== 'New AMC' ?
      (connection, ticket, data) => prepareLinkedAmc(connection, ticket, data, registration, check) : undefined,
    afterCreate: !registering || values.amcType === 'Existing AMC' ? undefined :
      (connection, ticket) => createRegistration(connection, ticket, registration, check),
    check,
    read,
    directoryCustomer,
    authorizeCreation(lines) {
      if (agreement === undefined) return null
      const signature = signatures.consumeAgreement(agreement, draft, lines)
      check(signature, invalidSignature, 403)
      return signature
    },
  })
  if (replay) return res.status(200).json(replay)
  res.status(201).json(formatTicket(values))
})

app.put('/api/tickets/:id', async (req, res) => {
  const values = ticket(req.body, req.params.id)
  await saveTicket(db, values, req.body, req.params.id, {
    check, read,
    verifyEdit: (row, lines) => {
      checkVersion(req, ticketVersion(row, lines))
      // Older clients can omit the type. Never treat their saved non-On-Call
      // ticket as a new On-Call request just because the default is On-Call.
      if (!read(req.body, 'requestType')) values.requestType = currentRequestType(row.requestType)
      Object.assign(values,
        requestExtras(req.body, values.requestType, check, read, row),
        ticketAmounts(req.body, values.requestType, row.requestType),
      )
    },
  })
  res.json(formatTicket(values))
})

app.get('/api/tickets/:id/report', async (req, res) => {
  const { state } = await reportState(db, req.params.id, check)
  if (req.query.editor === '1' && !state.report) {
    const [[profile]] = await db.execute(
      'SELECT c.whatsapp FROM customers c JOIN tickets t ON BINARY t.customer=c.customer AND t.mobile=c.mobile WHERE t.id=?',
      [req.params.id],
    )
    if (profile?.whatsapp) state.whatsapp = profile.whatsapp
  }
  res.json(req.query.editor === '1' ? state : state.report)
})

// Save only the rating, and only against the report the customer reviewed.
app.patch('/api/tickets/:id/report', async (req, res) => {
  const { report, rating } = req.body ?? {}
  check([1, 2, 3, 4, 5].includes(rating), 'Choose 1 to 5 stars.')
  const [[row]] = await db.execute(
    'SELECT CAST(details AS CHAR) AS details FROM service_reports WHERE ticketId = ?',
    [req.params.id],
  )
  const changed = 'The report changed. Reopen it before collecting feedback.'
  const saved = row && JSON.parse(row.details)
  if (saved) delete saved.signatures
  check(saved && isDeepStrictEqual(saved, report), changed, 409)
  const [result] = await db.execute(
    `UPDATE service_reports r JOIN tickets t ON t.id=r.ticketId
     SET r.details = JSON_SET(r.details, '$.rating', CAST(? AS UNSIGNED))
     WHERE r.ticketId = ? AND t.archivedAt IS NULL AND BINARY CAST(r.details AS CHAR) = BINARY ?`,
    [rating, req.params.id, row.details],
  )
  check(result.affectedRows, changed, 409)
  res.status(204).end()
})

app.put('/api/tickets/:id/report', async (req, res) => {
  const editor = req.query.editor === '1'
  const report = editor ? req.body?.report : req.body
  const error = validateReport(report)
  check(!error, error)
  const prices = report.pricing?.products
  if (prices) {
    const [[ticket]] = await db.execute(
      `SELECT t.id, t.product, t.brand, t.model, r.details FROM tickets t
       LEFT JOIN service_reports r ON r.ticketId = t.id WHERE t.id = ?`,
      [req.params.id],
    )
    check(ticket, 'Ticket no longer exists. Refresh the page.', 404)
    const saved = typeof ticket.details === 'string' ? JSON.parse(ticket.details) : ticket.details
    const previous = saved?.pricing?.products
    // Keep historical prices attached to their original product descriptions and quantities.
    if (!previous || !sameReportProducts(prices, previous)) {
      const products = await ticketProducts(db, ticket)
      check(sameReportProducts(prices, products), 'Ticket products changed. Reopen the ticket.', 409)
    }
  }
  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    const current = await reportState(connection, req.params.id, check, true)
    check(editor || !current.state.signatures, 'Reopen the signed report before saving.', 409)
    // Preserve the original type and terms on previously saved reports.
    check(isDeepStrictEqual(report.acceptedQuote, current.state.report?.acceptedQuote),
      'Quotation charges changed. Reopen the service report.', 409)
    if (!isDeepStrictEqual(report.reportProducts, current.state.report?.reportProducts)) {
      check(editor && !current.state.signatures, 'Reopen the unsigned report to edit products.', 409)
    }
    check(current.state.ticketServiceType !== 'Project', 'Accept a sent quotation before creating a project report.', 409)
    const fixedType = current.state.report?.serviceType ?? current.state.ticketServiceType
    if (!editor && report.serviceType === '') report.serviceType = fixedType
    check(report.serviceType === fixedType, 'Service type changed. Reopen the service report.', 409)
    if (isAmc(report.serviceType)) {
      const { state } = current
      // A rating collected with the second signature does not change the terms reviewed.
      const unchanged = state.signatures && isDeepStrictEqual(
        { ...state.report, rating: undefined }, { ...report, rating: undefined })
      if (!unchanged) {
        const coverage = state.amc ?? unverifiedAmc()
        check(!report.amc || isDeepStrictEqual(report.amc, coverage),
          'AMC details changed. Reopen the service report before saving.', 409)
        report.amc = coverage
      }
    }
    const details = editor ? signedReport(current, report, req.body, check) : report
    await connection.execute(
      `INSERT INTO service_reports (ticketId, details) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE details = VALUES(details)`,
      [req.params.id, JSON.stringify(details)],
    )
    // A saved edit or on-device customer signature invalidates outstanding email access.
    if (signatures?.invalidateReport && current.state.report &&
        (req.body.role === 'customer' || !isDeepStrictEqual(
          { ...current.state.report, rating: undefined }, { ...report, rating: undefined }))) {
      await signatures.invalidateReport(connection, req.params.id)
    }
    const updated = editor && await reportState(connection, req.params.id, check)
    await connection.commit()
    if (editor) res.json(updated.state)
    else res.status(204).end()
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
})

app.get('/api/customers', async (req, res) => {
  if (req.query.view === 'page') {
    const { before } = req.query
    check(before === undefined || (typeof before === 'string' &&
      /^[1-9]\d{0,9}$/.test(before) && Number(before) <= 4294967295), 'Invalid cursor.')
    return res.json(await customerPage(db, Number(before ?? 4294967296)))
  }
  const [rows] = await db.query('SELECT customer, name, type, contact, mobile, whatsapp, email, address, gst, hiddenFromHistory, serial FROM customers WHERE archivedAt IS NULL ORDER BY serial DESC')
  res.json(rows)
})

app.param('serial', (req, res, next, serial) => {
  check(/^[1-9]\d{0,9}$/.test(serial), 'Invalid customer number.')
  next()
})

async function updateCustomer(serial, changes) {
  const [result] = await db.query(
    'UPDATE customers SET ? WHERE serial = ? AND archivedAt IS NULL',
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
  await transaction(db, async connection => {
    const [[row]] = await connection.execute('SELECT * FROM customers WHERE serial = ? AND archivedAt IS NULL FOR UPDATE', [req.params.serial])
    check(row, 'Customer no longer exists. Refresh the page.', 404)
    checkVersion(req, customerVersion(row))
    await connection.query('UPDATE customers SET ? WHERE serial = ? AND archivedAt IS NULL', [details, req.params.serial])
  })
  res.json(details)
})

registerProtection(app, db, check)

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
  const { rowNumbers } = req.body
  check(rowNumbers === undefined || (Array.isArray(rowNumbers) && rowNumbers.length === customers.length &&
    rowNumbers.every(n => Number.isSafeInteger(n) && n > 0 && n <= 5021)), 'Invalid Excel row numbers.')
  const rows = customers.map((data, index) => directoryCustomer(data, rowNumbers ? rowNumbers[index] - 1 : index))
  let imported = 0
  const connection = await db.getConnection()
  try {
    // Serialize customer creation with concurrent workbooks and New Ticket.
    await lockCustomers(connection)
    await connection.beginTransaction()
    const pending = await planCustomerImport(connection, rows, rowNumbers, check)
    imported = await insertCustomers(connection, pending, new Set())
    check(imported === pending.length, 'Customer details changed. Review the workbook and retry. No customers were imported.', 409)
    await connection.commit()
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    await releaseCustomers(connection)
  }
  res.json({ imported, skipped: rows.length - imported })
}

async function changeTicket(req, work) {
  return transaction(db, async connection => {
    const [[row]] = await connection.execute('SELECT * FROM tickets WHERE id = ? AND archivedAt IS NULL FOR UPDATE', [req.params.id])
    check(row, 'Ticket no longer exists.', 404)
    const lines = await ticketProducts(connection, row)
    const current = await currentAmc(connection, row, true)
    checkVersion(req, ticketVersion(current, lines))
    return work(connection, current, lines, row)
  })
}

app.put('/api/tickets/:id/engineer-signature', async (req, res) => {
  check(req.get('X-Record-Version'), 'Reopen the ticket before signing.', 409)
  const signature = await changeTicket(req, (connection, current, lines, row) => {
    check(serviceRequests.includes(currentRequestType(row.requestType)), 'Only service tickets support engineer signatures.')
    return updateEngineer(connection, row, lines, req.body, check, current)
  })
  res.json({ signature })
})

app.patch('/api/tickets/:id', async (req, res) => {
  const status = choice(req.body?.status, ['Completed', 'Pending'])
  const changes = { status }
  if (status === 'Completed' && req.body.feedback !== undefined) {
    changes.feedback = read(req.body, 'feedback', 12000)
  }
  const next = await changeTicket(req, async (connection, row, lines) => {
    await connection.query('UPDATE tickets SET ? WHERE id = ?', [changes, req.params.id])
    return ticketVersion({ ...row, ...changes }, lines)
  })
  if (req.get('X-Record-Version')) changes.editVersion = next
  res.json(changes)
})

app.use((error, req, res, next) => {
  if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This number is already in use.' })
  if (error.publicMessage) return res.status(error.status).json({ error: error.publicMessage })
  if (error.status === 413) return res.status(413).json({ error: 'Request too large. Send less data at once.' })
  if (error.status === 400) return res.status(400).json({ error: 'Invalid request body.' })
  console.error('Request failed:', error.code ?? error.name)
  res.status(503).json({ error: 'Database unavailable. Check XAMPP and try again.' })
})

await db.query('SELECT 1')
const handler = PORT === '3101' && process.env.ITECH_NETWORK_BRIDGE === '1'
  ? (await import('./networkBridge.js')).withNetwork(app, signatures?.signingSite)
  : PORT === '3101' && process.env.ITECH_DEMO_BRIDGE === '1'
    ? (await import('./demoBridge.js')).withDemo(app)
    : app
const listener = handler.listen(Number(PORT), '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Local API listening on port ' + PORT)
  process.send?.({ port: Number(PORT), teamEnabled: process.env.TC_ENABLED !== 'false' })
})
if (process.send) {
  listeners.push(listener)
  process.on('message', async message => {
    if (message !== 'shutdown') return
    await Promise.all(listeners.map(server => new Promise(resolve => server.close(resolve))))
    await Promise.all([...new Set([db, teamPool])].map(pool => pool.end()))
    process.exit(0)
  })
}
