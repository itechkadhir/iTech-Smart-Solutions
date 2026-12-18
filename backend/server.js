import { createHash, randomBytes } from 'node:crypto'
import express from 'express'
import mysql from 'mysql2/promise'
import { validateReport } from './serviceReports.js'

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, PORT } = process.env
const db = mysql.createPool({
  host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD,
  database: DB_NAME, dateStrings: true, charset: 'utf8mb4', connectionLimit: 5,
})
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
app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1')
    res.json({ status: 'ok' })
  } catch {
    res.status(503).json({ status: 'unavailable' })
  }
})

app.post('/api/customers/import', express.json({ limit: '5mb' }), importCustomers)
app.use(express.json({ limit: '128kb' }))

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, publicMessage: message })
}

function read(data, key, max = 255) {
  const value = data?.[key] ?? ''
  check(typeof value === 'string' && value.trim().length <= max, 'Invalid ' + key + ' (maximum ' + max + ' characters).')
  return value.trim()
}

function jobNumber(data, previous) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a record.')
  const number = read(data, 'id', 100) || previous
  check(number !== '.' && number !== '..', 'Invalid record number.')
  return number || 'JOB-' + randomBytes(6).toString('hex').toUpperCase()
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

function ticketCustomer(data) {
  return {
    customer: read(data, 'customer'),
    name: read(data, 'name'),
    type: choice(read(data, 'type') || 'Company', ['Company']),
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
      check(typeof value === 'string' && value.isWellFormed(), 'Invalid text in ' + field + '.')
    }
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

function ticket(data, previousId) {
  const id = jobNumber(data, previousId)
  const requestType = choice(currentRequestType(read(data, 'requestType')) || 'Service request', [
    'Service request',
    'Product sales',
    'Project',
    'AMC',
  ])
  const category = read(data, 'serviceCategory')
  const date = read(data, 'date', 30)
    || new Date().toISOString().slice(0, 16) + ':00.000Z'
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(date), 'Invalid ticket time.')
  return {
    id, ...ticketCustomer(data),
    date: timestamp(date.slice(0, 16)),
    department: read(data, 'department'),
    priority: choice(read(data, 'priority') || 'Normal', ['Normal', 'High']),
    requestType,
    serviceCategory: requestType === 'Service request' && category
      ? choice(category, ['Software', 'Hardware', 'None'])
      : null,
    product: read(data, 'product'),
    brand: read(data, 'brand'),
    model: read(data, 'model'),
    issue: read(data, 'issue', 12000),
    historyKey: read(data, 'historyKey', 4096) || null,
  }
}

function formatTicket(row) {
  return {
    ...row,
    requestType: currentRequestType(row.requestType),
    date: row.date.slice(0, 16).replace(' ', 'T') + ':00.000Z',
  }
}

app.get('/api/tickets', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM tickets ORDER BY createdAt DESC')
  res.json(rows.map(formatTicket))
})

app.post('/api/tickets', async (req, res) => {
  const values = ticket(req.body)
  await db.query('INSERT INTO tickets SET ?', [values])
  res.status(201).json(formatTicket({ ...values, status: 'New' }))
})

app.put('/api/tickets/:id', async (req, res) => {
  const values = ticket(req.body, req.params.id)
  const [result] = await db.query(
    'UPDATE tickets SET ? WHERE id = ?',
    [values, req.params.id],
  )
  check(result.affectedRows, 'Ticket no longer exists. Refresh the page.', 404)
  res.json(formatTicket(values))
})

app.get('/api/tickets/:id/report', async (req, res) => {
  const [rows] = await db.execute(
    `SELECT r.details FROM tickets t
     LEFT JOIN service_reports r ON r.ticketId = t.id
     WHERE t.id = ?`,
    [req.params.id],
  )
  check(rows.length, 'Ticket no longer exists. Refresh the page.', 404)
  const { details } = rows[0]
  res.json(typeof details === 'string' ? JSON.parse(details) : details)
})

app.put('/api/tickets/:id/report', async (req, res) => {
  const error = validateReport(req.body)
  check(!error, error)
  const [result] = await db.execute(
    `INSERT INTO service_reports (ticketId, details)
     SELECT id, ? FROM tickets WHERE id = ?
     ON DUPLICATE KEY UPDATE details = VALUES(details)`,
    [JSON.stringify(req.body), req.params.id],
  )
  check(result.affectedRows, 'Ticket no longer exists. Refresh the page.', 404)
  res.status(204).end()
})

app.get('/api/customers', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM customers ORDER BY serial DESC')
  res.json(rows)
})

app.param('serial', (req, res, next, serial) => {
  check(/^[1-9]\d{0,9}$/.test(serial), 'Invalid customer number.')
  next()
})

async function updateCustomer(serial, changes) {
  const [result] = await db.query(
    'UPDATE customers SET ? WHERE serial = ?',
    [changes, serial],
  )
  check(result.affectedRows, 'Customer no longer exists. Refresh the page.', 404)
}

app.put('/api/customers/:serial', async (req, res) => {
  const data = req.body
  const fields = ['name', 'contact', 'mobile', 'email', 'gst', 'address']
  check(
    data && Object.keys(data).length === fields.length &&
      fields.every(key => typeof data[key] === 'string' && data[key].isWellFormed()),
    'Send only the six customer details. Use empty text for blank fields.',
  )
  const details = {
    name: read(data, 'name'),
    contact: read(data, 'contact'),
    mobile: read(data, 'mobile', 50),
    gst: read(data, 'gst', 50),
    ...customer(data),
  }
  check(Object.values(details).some(Boolean), 'Enter at least one customer detail.')
  await updateCustomer(req.params.serial, details)
  res.json(details)
})

app.delete('/api/customers/:serial', async (req, res) => {
  const [result] = await db.execute(
    'DELETE FROM customers WHERE serial = ?',
    [req.params.serial],
  )
  check(result.affectedRows, 'Customer no longer exists. Refresh the page.', 404)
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
  const { serial } = req.params
  const [rows] = await db.execute(
    `SELECT t.id AS reference, t.date AS occurred,
            t.issue AS description, t.status
       FROM customers c JOIN tickets t
         ON BINARY t.customer = c.customer
         OR (t.customer = '' AND c.name <> '' AND BINARY LOWER(t.name) = LOWER(c.name)
             AND ((c.mobile <> '' AND BINARY t.mobile = c.mobile)
               OR (c.email <> '' AND BINARY LOWER(t.email) = LOWER(c.email))))
      WHERE c.serial = ?
      ORDER BY t.date DESC, t.createdAt DESC`,
    [serial],
  )
  res.json(rows.map(row => ({
    ...row,
    occurred: row.occurred.replace(' ', 'T') + 'Z',
  })))
})

async function importCustomers(req, res) {
  const customers = req.body?.customers
  check(
    Array.isArray(customers) && customers.length >= 1 && customers.length <= 5000,
    'Send between 1 and 5,000 customers per import.',
  )
  const rows = customers.map(directoryCustomer)
  let imported = 0
  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    // Preserve workbook order and avoid spending serial numbers on known IDs.
    const [existing] = await connection.query(
      `SELECT customer, name, contact, mobile, email, address, whatsapp, gst
         FROM customers
        WHERE customer IN (?) OR (customer LIKE 'CUST-%' AND name IN (?))`,
      [rows.map(row => row.customer), rows.map(row => row.name)],
    )
    const seen = new Set(existing.map(row => row.customer))
    // A migrated customer keeps its original ID even when the current hash differs.
    for (const row of existing) {
      if (/^CUST-[0-9A-F]{20}$/.test(row.customer)) seen.add(generatedCustomerId(row))
    }
    for (const row of rows) {
      if (seen.has(row.customer)) continue
      seen.add(row.customer)
      try {
        const [result] = await connection.query('INSERT INTO customers SET ?', [row])
        check(!result.warningStatus, 'Could not store all customer details. No customers were imported.')
        imported++
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error
      }
    }
    await connection.commit()
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
  res.json({ imported, skipped: rows.length - imported })
}

app.patch('/api/tickets/:id', async (req, res) => {
  const status = choice(req.body?.status, ['Completed', 'Pending'])
  const changes = { status }
  if (status === 'Completed' && req.body.feedback !== undefined) {
    changes.feedback = read(req.body, 'feedback', 12000)
  }
  const [result] = await db.query('UPDATE tickets SET ? WHERE id = ?', [changes, req.params.id])
  check(result.affectedRows, 'Ticket no longer exists.', 404)
  res.json(changes)
})

app.delete('/api/tickets/:id', async (req, res) => {
  const [result] = await db.execute('DELETE FROM tickets WHERE id = ?', [req.params.id])
  check(result.affectedRows, 'Ticket no longer exists.', 404)
  res.status(204).end()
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
app.listen(Number(PORT), '127.0.0.1', () => console.log('Local API listening on port ' + PORT))
