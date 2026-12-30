import { createHash, randomUUID } from 'node:crypto'
import { sendTerms } from './termsPdf.js'
import { requestLabel, serviceLabel } from '../shared/recordOptions.mjs'
import { transaction, ticketVersion } from './recordVersions.js'
import { ticketProducts } from './products/tickets.js'
import { financialYear } from './ticketRequests.js'
import { check, decode, text, validateInk } from './signing/validation.js'
import { challanPdf, termsFile } from './challanPdf.js'
import { projectChallans } from './projectChallans.js'
import { challanQuotation } from './quotationLinks.js'

async function nextNumber(db) {
  const year = financialYear()
  await db.execute(
    'INSERT INTO delivery_challan_sequences (yearStart,lastNumber) VALUES (?,1) ON DUPLICATE KEY UPDATE lastNumber=lastNumber+1',
    [year],
  )
  const [[row]] = await db.execute(
    'SELECT lastNumber FROM delivery_challan_sequences WHERE yearStart=?',
    [year],
  )
  return 'iTSS' + year + '-' + (year + 1) + '/DC-' + String(row.lastNumber).padStart(4, '0')
}

function handover(ticket, sale, products) {
  const { id, customer: key, name, address, mobile, email, gst, contact } = ticket
  return {
    ticketId: id,
    sale,
    customer: { key, name, mobile, email },
    address,
    gst,
    receiver: contact || name,
    receiverPhone: mobile,
    person: '',
    phone: '',
    transport: '',
    vehicle: '',
    eway: '',
    discrepancies: '',
    condition: '',
    accessories: '',
    items: products.map((p) => ({
      brand: p.brand || '',
      description: [p.product, p.model].filter(Boolean).join(' '),
      serial: p.serials.join(', '),
      quantity: String(p.quantity),
      hsn: '',
      rate: '',
      accessories: '',
    })),
  }
}

async function defaults(db, ticket, sale, products) {
  const { id, customer: key } = ticket
  const d = handover(ticket, sale, products)
  if (sale) {
    const quote = (await challanQuotation(db, id, true))?.quote
    d.quotation = quote?.number || ''
    d.order = ''
    if (quote?.items?.length)
      d.items = quote.items.map((p) => ({
        brand: p.brand || '',
        description: [p.name, p.description].filter(Boolean).join(' · '),
        quantity: p.quantity,
        rate: p.price,
        hsn: p.hsn ?? '',
        serial: '',
      }))
  } else {
    const [[record]] = await db.execute('SELECT details FROM product_receipts WHERE ticketId=?', [id])
    const [[report]] = await db.execute('SELECT details FROM service_reports WHERE ticketId=?', [id])
    const receipt = record && decode(record.details)
    d.service = serviceLabel(ticket.requestType)
    d.problem = ticket.issue
    d.work = report ? decode(report.details).action || '' : ''
    d.payment = ''
    d.original = ''
    d.receipt = ''
    if (receipt?.customer.key === key && receipt.ticketId === id) {
      d.receipt = receipt.number
      d.original = receipt.items
        .map((i) => i.condition)
        .filter(Boolean)
        .join('; ')
      d.problem = [...new Set(receipt.items.map((i) => i.problem))].join('; ')
      d.items = receipt.items.map((i) => ({
        brand: i.brand || '',
        description: i.description,
        serial: i.serial,
        quantity: i.description.match(/· Qty (\d+)/)?.[1] || '1',
        accessories: i.accessories,
      }))
    }
  }
  return d
}

function edit(d, input) {
  check(!d.receiverInk && !d.deliveryInk, 'Clear the first signature before editing.', 409)
  const read = (key, max = 150, required = false) => text(input?.[key], max, key, required)
  for (const key of [
    'address',
    'receiver',
    'receiverPhone',
    'person',
    'phone',
    'transport',
    'condition',
  ]) {
    d[key] = read(key, key === 'address' ? 6000 : key === 'condition' ? 2000 : 255)
  }
  for (const key of ['gst', 'eway', 'vehicle']) d[key] = read(key)
  d.discrepancies = read('discrepancies', 2000) || 'None'
  d.date = read('date', 10)
  d.time = read('time', 5)
  check(
    (!d.date || (/^\d{4}-\d\d-\d\d$/.test(d.date) &&
      Number.isFinite(Date.parse(d.date)) &&
      new Date(d.date).toISOString().startsWith(d.date))) &&
      (!d.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)),
    'Check the delivery date and time.',
  )
  if (d.sale) {
    d.quotation = read('quotation')
    d.order = read('order')
    d.accessories = read('accessories', 2000)
  } else {
    d.original = read('original', 6000)
    d.work = read('work', 12000)
    d.problem = read('problem', 12000)
    d.payment = read('payment', 255)
  }
  check(
    Array.isArray(input.items) && input.items.length <= 50,
    'Enter up to 50 products.',
  )
  let total = 0
  d.items = input.items.map((p) => {
    const brand = text(p?.brand ?? '', 255, 'the brand name', false)
    const description = text(p?.description, 3000, 'the product description', false)
    const serial = text(p.serial, 1000, 'the serial number', false)
    const quantity = text(p.quantity, 6, 'the quantity', false)
    check(!quantity || /^[1-9]\d{0,5}$/.test(quantity), 'Enter a positive whole quantity.')
    if (!d.sale)
      return {
        brand,
        description,
        serial,
        quantity,
        accessories: text(p.accessories, 2000, 'the accessories', false),
      }
    const hsn = text(p.hsn, 32, 'the HSN code', false)
    const rate = text(p.rate, 14, 'the unit rate', false)
    check(
      !rate || /^\d{1,10}(\.\d{1,2})?$/.test(rate),
      'Enter a non-negative rate with up to two decimal places.',
    )
    const amount = Math.round(Number(rate) * 100) * Number(quantity)
    total += amount
    check(Number.isSafeInteger(total), 'Total is too large.')
    return { brand, description, serial, quantity, hsn, rate, amount }
  })
  if (d.sale) d.total = total
}

function sign(d, body) {
  check(d.number && ['receiver', 'delivery'].includes(body.role), 'Save the challan before signing.')
  check(!(d.receiverInk && d.deliveryInk), 'The signed challan is final.', 409)
  const key = body.role + 'Ink'
  if (body.action === 'clear' && d[key]) {
    delete d[key]
    return
  }
  check(
    body.action === 'sign' && body.consent === true && !d[key],
    'Confirm the handover before signing.',
  )
  check(d.receiver && d.person && d.items.length && d.items.every(item => item.description && item.quantity),
    'Complete signatory names and delivery items before signing.')
  d[key] = {
    strokes: validateInk(body.strokes),
    sealed: body.role === 'delivery' && body.sealed === true,
    signedAt: new Date().toISOString(),
  }
}

export function registerChallans(app, db, publicCheck) {
  const path = '/api/tickets/:id/challan'
  for (const sale of [true, false]) {
    app.get('/api/challan-terms/' + (sale ? 'new' : 'service'), (_, res) =>
      sendTerms(res, termsFile(sale)),
    )
  }
  function route(method, suffix = '') {
    app[method](path + suffix, async (req, res) => {
      try {
        const state = await transaction(db, async (connection) => {
          const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id=? AND archivedAt IS NULL FOR UPDATE', [
            req.params.id,
          ])
          check(ticket, 'Ticket not found.', 404)
          const kind = requestLabel(ticket.requestType)
          if (kind === 'Project') {
            return projectChallans(connection, ticket, req, suffix, { handover, edit, sign, nextNumber })
          }
          check(!req.query.key, 'Project challan not found.', 404)
          check(['Service', 'Sales'].includes(kind), 'Select a sales or service ticket.', 409)
          const sale = kind === 'Sales'
          const [[row]] = await connection.execute(
            'SELECT details,revision' +
              (suffix ? ',signedPdf' : '') +
              ' FROM delivery_challans WHERE ticketId=?',
            [ticket.id],
          )
          const products = row ? null : await ticketProducts(connection, ticket)
          const d = row ? decode(row.details) : await defaults(connection, ticket, sale, products)
          // Include linked documents so a new receipt or quotation cannot silently change the draft.
          const revision =
            row?.revision ??
            createHash('sha256')
              .update(ticketVersion(ticket, products))
              .update(JSON.stringify(d))
              .digest('hex')
          if (method === 'put' || suffix)
            check(
              revision === (suffix ? req.query.revision : req.body?.revision),
              'Ticket or challan changed. Reopen the challan.',
              409,
            )
          check(
            d.ticketId === ticket.id && d.customer.key === ticket.customer && d.sale === sale,
            'The saved challan belongs to the original customer and ticket type.',
            409,
          )
          if (suffix) check(row, 'Save the challan first.', 409)
          if (method === 'get') return { challan: d, revision, pdf: row?.signedPdf }
          if (req.body.action === 'save') edit(d, req.body.details)
          else sign(d, req.body)
          const next = randomUUID()
          if (!row) {
            d.number = await nextNumber(connection)
            await connection.execute(
              'INSERT INTO delivery_challans (ticketId,challanNo,details,revision) VALUES (?,?,?,?)',
              [ticket.id, d.number, JSON.stringify(d), next],
            )
          } else {
            const pdf = d.receiverInk && d.deliveryInk ? await challanPdf(d) : null
            await connection.execute(
              'UPDATE delivery_challans SET details=?,revision=?,signedPdf=? WHERE ticketId=?',
              [JSON.stringify(d), next, pdf, ticket.id],
            )
          }
          return { challan: d, revision: next }
        })
        if (!suffix) return res.json(state)
        const filename = state.challan.number.replace('/', '-') + '.pdf'
        res.set(
          'Content-Disposition',
          (req.query.download ? 'attachment' : 'inline') + '; filename="' + filename + '"',
        )
        res.type('application/pdf').send(state.pdf || (await challanPdf(state.challan)))
      } catch (error) {
        if (error.safe) publicCheck(false, error.message, error.status)
        throw error
      }
    })
  }
  route('get')
  route('put')
  route('get', '/pdf')
}
