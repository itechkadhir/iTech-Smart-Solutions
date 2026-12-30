import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sendTerms } from './termsPdf.js'
import { transaction, ticketVersion } from './recordVersions.js'
import { ticketProducts } from './products/tickets.js'
import { financialYear } from './ticketRequests.js'
import { check, decode, text, validateInk } from './signing/validation.js'
import { amcPdf, termsFile } from './amcPdf.js'
import { amcTotals, categories, renewalKey } from '../shared/amc.mjs'
import { searchContracts } from './amcHistory.js'
import { confirmedRenewal, confirmRenewal, lockCoverage, previousExpiry } from './amcRenewals.js'

async function nextNumber(db) {
  const year = financialYear()
  await db.execute(
    'INSERT INTO amc_sequences (yearStart,lastNumber) VALUES (?,1) ON DUPLICATE KEY UPDATE lastNumber=lastNumber+1',
    [year],
  )
  const [[row]] = await db.execute('SELECT lastNumber FROM amc_sequences WHERE yearStart=?', [year])
  return 'iTSS' + year + '-' + (year + 1) + '/AMC-' + String(row.lastNumber).padStart(4, '0')
}

function draft(ticket, products, prior) {
  const renewal = ticket.amcType === 'AMC Renewal'
  return {
    ticketId: ticket.id,
    type: renewal ? 'Renewal' : ticket.amcType === 'Existing AMC' ? 'Existing' : 'New',
    previous: renewal ? prior?.number || ticket.amcNumber : '',
    assigned: renewal ? '' : ticket.amcNumber || '',
    customer: {
      key: ticket.customer,
      name: ticket.name,
      mobile: ticket.mobile,
      email: ticket.email,
    },
    address: ticket.address || '',
    gst: ticket.gst || '',
    receiver: ticket.contact || ticket.name,
    person: '',
    start: '',
    expiry: renewal ? '' : ticket.amcExpiry || '',
    category: prior?.category || categories[0],
    visits: prior?.visits || '',
    breakdowns: prior?.breakdowns || '',
    items:
      prior?.items ||
      products.map((p) => ({
        brand: p.brand || '',
        description: p.product,
        model: p.model || '',
        serial: p.serials.join(', '),
        quantity: String(p.quantity),
        hsn: '',
        rate: '',
      })),
  }
}

function edit(d, input) {
  check(!d.customerInk && !d.authorizedInk, 'Clear the first signature before editing.', 409)
  const read = (key, max = 150, required = false) => text(input?.[key], max, key, required)
  d.address = read('address', 6000)
  d.gst = read('gst', 100, false)
  d.receiver = read('receiver', 255)
  d.person = read('person', 255)
  d.category = read('category')
  check(categories.includes(d.category), 'Choose an AMC category.')
  for (const key of ['date', 'start', 'expiry']) {
    const value = read(key, 10)
    check(
      !value || (/^\d{4}-\d\d-\d\d$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().startsWith(value)),
      'Check the AMC dates.',
    )
    d[key] = value
  }
  check(!d.expiry || d.expiry >= d.start, 'Expiry cannot precede the start date.')
  d.time = read('time', 5)
  check(!d.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time), 'Check the contract time.')
  for (const key of ['visits', 'breakdowns']) {
    d[key] = read(key, 5)
    check(!d[key] || /^\d+$/.test(d[key]), 'Enter whole numbers for visits and calls.')
  }
  check(
    Array.isArray(input.items) && input.items.length && input.items.length <= 50,
    'Enter 1 to 50 products.',
  )
  d.items = input.items.map((p) => ({
    ...(p?.brand && { brand: text(p.brand, 255, 'the brand name', false) }),
    description: text(p?.description, 2000, 'the product description', false),
    model: text(p.model, 255, 'model number', false),
    serial: text(p.serial, 1000, 'serial number', false),
    quantity: text(p.quantity, 5, 'quantity', false),
    hsn: text(p.hsn, 32, 'HSN code', false),
    rate: text(p.rate, 12, 'unit rate', false),
  }))
  check(
    amcTotals(d.items),
    'Check quantities and rates. Use positive whole quantities and non-negative rates with up to two decimal places.',
  )
}

function sign(d, body) {
  check(
    d.number && ['customer', 'authorized'].includes(body.role),
    'Save the contract before signing.',
  )
  check(!(d.customerInk && d.authorizedInk), 'The signed contract is final.', 409)
  const key = body.role + 'Ink'
  if (body.action === 'clear' && d[key]) {
    delete d[key]
    return
  }
  check(
    body.action === 'sign' && body.consent === true && !d[key],
    'Accept the AMC terms before signing.',
  )
  d[key] = {
    strokes: validateInk(body.strokes),
    sealed: body.role === 'authorized' && body.sealed === true,
    signedAt: new Date().toISOString(),
  }
}

function applyChanges(d, body, coverage) {
  const renewal = d.type === 'Renewal'
  if (body.action === 'save') {
    const savedExpiry = d.expiry
    const confirmed = renewal && confirmedRenewal(d) && renewalKey(d)
    edit(d, body.details)
    coverage?.validate(d.start, d.expiry)
    if (renewal && confirmed !== renewalKey(d)) confirmRenewal(d, body.confirmed)
    // Prevent an edit followed by an undo from restoring an old ticket approval.
    if (d.number && savedExpiry !== d.expiry) d.coverageRevision = randomUUID()
    return
  }
  if (body.action === 'sign') {
    coverage?.validate(d.start, d.expiry)
    check(d.start && d.expiry && d.receiver && d.person, 'Complete the coverage dates and signatory names before signing.')
    check(!renewal || confirmedRenewal(d), 'Confirm the renewal details before signing.', 409)
  }
  sign(d, body)
}

function editorContract(d, finalized) {
  const { confirmationHash, coverageRevision, ...details } = d
  if (!finalized && d.type === 'Renewal' && !confirmedRenewal(d)) delete details.confirmedAt
  return details
}

async function insertContract(connection, d, next) {
  d.number = d.assigned
  while (!d.number) {
    const number = await nextNumber(connection)
    const [[used]] = await connection.execute(
      'SELECT 1 FROM amc_contracts WHERE contractNo=? UNION ALL SELECT 1 FROM tickets WHERE amcNumber=? LIMIT 1',
      [number, number],
    )
    if (!used) d.number = number
  }
  await connection.execute(
    'INSERT INTO amc_contracts (ticketId,contractNo,details,revision) VALUES (?,?,?,?)',
    [d.ticketId, d.number, JSON.stringify(d), next],
  )
}

// Resolve the covered item from the locked original, not from editable browser fields.
export async function prepareLinkedAmc(connection, ticket, data, input, validate) {
  const [[row]] = await connection.execute(
    'SELECT revision, details FROM amc_contracts WHERE contractNo=? FOR UPDATE',
    [ticket.amcNumber],
  )
  validate(row && row.revision === input.revision, 'The contract changed. Find the AMC again.', 409)
  const original = decode(row.details)
  validate(!original.deletedAt, 'This AMC has been deleted.', 409)
  validate(original.customer.key === ticket.customer, 'Choose the customer on this contract.', 409)
  ticket.amcNumber = original.number
  ticket.amcExpiry = original.expiry || null
  if (ticket.amcType === 'AMC Renewal') {
    validate(input.confirmed === true, 'Confirm the renewal details and AMC terms.')
    const coverage = await lockCoverage(connection, null, original.number, ticket.customer, validate)
    coverage.validate(input.start, input.expiry)
    return
  }
  const item = Number.isInteger(input.productIndex) && original.items[input.productIndex]
  validate(item, 'Select a covered product.')
  const longName = item.description.length > 255
  const longSerial = item.serial.length > 255 || /[\r\n]/.test(item.serial)
  // Preserve the full contract text when it exceeds the ticket's short columns.
  const extra = [longName && item.description, longSerial && 'Serial: ' + item.serial]
  data.products = [
    {
      brand: item.brand || '',
      product: longName
        ? item.description.slice(0, 252).replace(/[\uD800-\uDBFF]$/, '') + '…'
        : item.description,
      problem: extra.filter(Boolean).join('\n'),
      model: item.model,
      quantity: Number(item.quantity || 1),
      serials: item.serial && !longSerial ? [item.serial] : [],
    },
  ]
}

// A new registration and its ticket share the same transaction and numbering locks.
export async function createRegistration(connection, ticket, input, publicCheck) {
  try {
    check(
      ticket.requestType === 'AMC' && ['New AMC', 'AMC Renewal'].includes(ticket.amcType),
      'Choose a new AMC or renewal.',
    )
    const d = draft(ticket, [])
    edit(d, { ...input, address: d.address, gst: d.gst })
    if (d.previous) confirmRenewal(d, input.confirmed)
    await insertContract(connection, d, randomUUID())
    // Renewal tickets retain the previous number and expiry. The new contract has its own number.
    if (d.previous) return
    await connection.execute('UPDATE tickets SET amcNumber=?,amcExpiry=? WHERE id=?', [
      d.number,
      d.expiry || null,
      ticket.id,
    ])
    ticket.amcNumber = d.number
    ticket.amcExpiry = d.expiry || null
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY')
      publicCheck(false, 'This AMC contract number has already been assigned.', 409)
    if (error.safe) publicCheck(false, error.message, error.status)
    throw error
  }
}

export function registerContracts(app, db, publicCheck) {
  app.post('/api/amc-history', async (req, res) => {
    res.json(await searchContracts(db, req.body, publicCheck))
  })
  const path = '/api/tickets/:id/amc'
  app.delete(path, async (req, res) => {
    await transaction(db, async (connection) => {
      const [[active]] = await connection.execute(
        'SELECT id FROM tickets WHERE id=? AND archivedAt IS NULL FOR UPDATE', [req.params.id],
      )
      publicCheck(active, 'Ticket archived or no longer available.', 409)
      const [[row]] = await connection.execute(
        'SELECT contractNo, revision, details, signedPdf IS NOT NULL AS finalized FROM amc_contracts WHERE ticketId=? FOR UPDATE',
        [req.params.id],
      )
      publicCheck(row, 'AMC not found.', 404)
      const contract = decode(row.details)
      publicCheck(!contract.deletedAt, 'This AMC was already deleted.', 409)
      publicCheck(req.get('X-Record-Version') === row.revision, 'AMC changed. Refresh and try again.', 409)
      publicCheck(
        !row.finalized && !contract.customerInk && !contract.authorizedInk,
        'Signed AMC contracts cannot be deleted.',
        409,
      )
      const [[linked]] = await connection.execute(
        `SELECT 1 FROM tickets WHERE amcNumber=? AND id<>?
         UNION ALL
         SELECT 1 FROM amc_contracts WHERE JSON_UNQUOTE(JSON_EXTRACT(details,'$.previous'))=?
         AND JSON_EXTRACT(details,'$.deletedAt') IS NULL LIMIT 1`,
        [row.contractNo, req.params.id, row.contractNo],
      )
      publicCheck(!linked, 'Another ticket or renewal uses this AMC. It cannot be deleted.', 409)
      // Keep the original ticket, contract contents and reserved number intact.
      await connection.execute(
        "UPDATE amc_contracts SET details=JSON_SET(details,'$.deletedAt',?), revision=? WHERE ticketId=?",
        [new Date().toISOString(), randomUUID(), req.params.id],
      )
    })
    res.sendStatus(204)
  })
  app.get('/api/amc-terms', (req, res) => req.query.original === '1'
    ? res.sendFile(fileURLToPath(termsFile))
    : sendTerms(res, termsFile))
  app.post('/api/amc-lookup', async (req, res) => {
    const number = req.body?.number
    publicCheck(
      typeof number === 'string' && number.trim() && number.length <= 100,
      'Enter the AMC number.',
    )
    const [[row]] = await db.execute(
      `SELECT c.details,c.revision,c.ticketId,t.type,t.contact,t.customer FROM amc_contracts c
       JOIN tickets t ON t.id=c.ticketId WHERE c.contractNo=? AND JSON_EXTRACT(c.details,'$.deletedAt') IS NULL`,
      [number.trim()],
    )
    publicCheck(row, 'No saved contract found. Check the AMC number.', 404)
    const {
      customer,
      address,
      gst,
      number: contractNo,
      start,
      expiry,
      category,
      visits,
      breakdowns,
      items,
    } = decode(row.details)
    publicCheck(
      row.customer === customer.key && (!req.body.customer || req.body.customer === customer.key),
      'This AMC belongs to another customer. Clear the selected customer and try again.',
      409,
    )
    res.json({
      number: contractNo,
      revision: row.revision,
      ticketId: row.ticketId,
      start,
      expiry,
      category,
      visits,
      breakdowns,
      items,
      profile: {
        customer: customer.key,
        name: customer.name,
        mobile: customer.mobile,
        email: customer.email,
        address,
        gst,
        type: row.type,
        contact: row.contact,
      },
    })
  })
  function route(method, suffix = '') {
    app[method](path + suffix, async (req, res) => {
      try {
        const state = await transaction(db, async (connection) => {
          const [[ticket]] = await connection.execute(
            'SELECT * FROM tickets WHERE id=? FOR UPDATE',
            [req.params.id],
          )
          check(ticket, 'Ticket not found.', 404)
          check(method === 'get' || !ticket.archivedAt, 'Restore the archived ticket before changing its AMC.', 409)
          check(ticket.requestType === 'AMC', 'Select an AMC ticket.', 409)
          const fields = 'SELECT ticketId,details,revision,signedPdf IS NOT NULL AS finalized' +
            (suffix ? ',signedPdf' : '') + ' FROM amc_contracts WHERE '
          const lock = method === 'put' ? ' FOR UPDATE' : ''
          let [[row]] = await connection.execute(fields + 'ticketId=?' + lock, [ticket.id])
          let prior, priorRevision
          if (!row && ticket.amcNumber) {
            const [[match]] = await connection.execute(fields + 'contractNo=?' + lock, [ticket.amcNumber])
            if (match) {
              prior = decode(match.details)
              priorRevision = match.revision
              check(!prior.deletedAt, 'This AMC has been deleted.', 410)
              check(
                prior.customer.key === ticket.customer,
                'Contract number unavailable for this customer.',
                409,
              )
              if (ticket.amcType === 'Existing AMC') row = match
              else
                check(ticket.amcType === 'AMC Renewal', 'This AMC number is already assigned.', 409)
            }
          }
          const saved = row && decode(row.details)
          const linked = Boolean(row && row.ticketId !== ticket.id)
          const predecessor = saved ? saved.previous : prior?.number
          let coverage
          if (method === 'put') {
            check(!linked, 'Use the original ticket to change this contract.', 409)
            check(!row?.finalized, 'The signed contract is final.', 409)
            if (req.body?.action !== 'clear') {
              const renewal = saved ? saved.type === 'Renewal' : ticket.amcType === 'AMC Renewal'
              check(!renewal || predecessor, 'Find the previous AMC before renewing.', 409)
              coverage = await lockCoverage(connection, saved?.number, predecessor, ticket.customer)
            }
          }
          const products = row ? null : await ticketProducts(connection, ticket)
          const d = saved || draft(ticket, products, prior)
          check(!d.deletedAt, 'This AMC has been deleted.', 410)
          check(
            d.customer.key === ticket.customer,
            'The contract belongs to the original customer.',
            409,
          )
          const revision =
            row?.revision ??
            createHash('sha256')
              .update(ticketVersion(ticket, products))
              .update(priorRevision || '')
              .update(JSON.stringify(d))
              .digest('hex')
          if (method === 'put' || suffix)
            check(
              revision === (suffix ? req.query.revision : req.body?.revision),
              'Ticket or contract changed. Reopen the AMC.',
              409,
            )
          if (suffix) check(row, 'Save the contract first.', 409)
          if (method === 'get') {
            if (suffix) return { contract: d, pdf: row.signedPdf }
            const expiry = prior && !row ? prior.expiry : await previousExpiry(connection, d.previous, ticket.customer)
            return { contract: editorContract(d, row?.finalized), revision, linked, previousExpiry: expiry }
          }
          applyChanges(d, req.body, coverage)
          const next = randomUUID()
          if (!row) {
            await insertContract(connection, d, next)
          } else {
            const pdf = d.customerInk && d.authorizedInk ? await amcPdf(d) : null
            await connection.execute(
              'UPDATE amc_contracts SET details=?,revision=?,signedPdf=? WHERE ticketId=?',
              [JSON.stringify(d), next, pdf, ticket.id],
            )
          }
          const expiry = coverage?.previousExpiry ?? await previousExpiry(connection, d.previous, ticket.customer)
          return { contract: editorContract(d, d.customerInk && d.authorizedInk), revision: next, previousExpiry: expiry }
        })
        if (!suffix) return res.json(state)
        const filename = state.contract.number.replace(/[^A-Za-z0-9_-]/g, '-') + '.pdf'
        res.set(
          'Content-Disposition',
          (req.query.download ? 'attachment' : 'inline') + '; filename="' + filename + '"',
        )
        res.type('application/pdf').send(state.pdf || (await amcPdf(state.contract)))
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY')
          publicCheck(false, 'This AMC number has already been assigned.', 409)
        if (error.safe) publicCheck(false, error.message, error.status)
        throw error
      }
    })
  }
  route('get')
  route('put')
  route('get', '/pdf')
}
