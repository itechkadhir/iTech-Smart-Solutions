import { randomUUID } from 'node:crypto'
import { check, decode, digest } from './signing/validation.js'
import { challanPdf } from './challanPdf.js'

const hash = data => digest(JSON.stringify(data)).toString('hex')
const stale = 'Project deliveries or quotation details changed. Reopen the challan and review the quantities.'
const manualKey = (description, quoteId = '') =>
  'manual-' + hash([quoteId, description.trim().replace(/\s+/g, ' ').toLowerCase()])

async function quotations(db, ticket) {
  const [records] = await db.execute(
    `SELECT id, details FROM quotation_records WHERE revision > 0 AND
     (JSON_UNQUOTE(JSON_EXTRACT(details,'$.ticketId'))=? OR
       (JSON_EXTRACT(details,'$.ticketId') IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.reference'))=?))
     ORDER BY updatedAt DESC, id`, [ticket.id, ticket.id])
  const result = []
  for (const row of records) {
    const q = decode(row.details)
    const same = q.ticketId === ticket.id && q.ticketCustomer === ticket.customer
    const legacy = q.ticketId === undefined && q.reference === ticket.id && q.name === ticket.name
    if (!same && !legacy) continue
    const items = q.items.map((item, index) => ({
      line: row.id + '/' + (item.id || index),
      description: [item.name, item.description].filter(Boolean).join(' · '),
      ordered: Number(item.quantity), rate: Number(item.price).toFixed(2), hsn: '', serial: '',
    }))
    result.push({ id: row.id, number: q.number, items, version: hash([q.number, items]) })
  }
  return result
}

function progress(rows, quotes) {
  const totals = new Map()
  for (const row of rows) {
    if (row.status !== 'Signed') continue
    for (const item of row.items) {
      if (!totals.has(item.line)) {
        totals.set(item.line, { line: item.line, quoteId: row.quoteId, quotation: row.quotation,
          description: item.description, ordered: item.ordered, delivered: 0, rate: item.rate, hsn: item.hsn })
      }
      totals.get(item.line).delivered += Number(item.quantity)
    }
  }
  for (const q of quotes) {
    for (const item of q.items) {
      totals.set(item.line, { ...item, quoteId: q.id, quotation: q.number,
        delivered: totals.get(item.line)?.delivered || 0 })
    }
  }
  return totals
}

// The ticket row is locked by the caller for the entire operation. Recheck the
// totals at BOTH signatures so two pending handovers cannot exceed the order.
function quantities(d, input, totals, quote, signing) {
  const lines = new Set()
  let complete = true
  d.items.forEach((p, index) => {
    const source = input.items[index]
    const line = typeof source.line === 'string' && source.line && !source.line.startsWith('manual-')
      ? source.line : manualKey(p.description, d.quoteId)
    const plan = totals.get(line)
    const quoted = !line.startsWith('manual-')
    if (quoted) {
      check(quote?.items.some(item => item.line === line) && plan?.quoteId === quote.id && plan.description === p.description &&
        plan.rate === p.rate, stale, 409)
    } else {
      check(!Array.from(totals.values()).some(item => !item.line.startsWith('manual-') &&
        (!quote || item.quoteId === quote.id) && manualKey(item.description, d.quoteId) === line),
        'Use the linked quotation row for this product.')
    }
    check(!lines.has(line), 'Combine duplicate product rows into one delivery quantity.')
    lines.add(line)
    const ordered = plan?.ordered ?? Number(source.ordered)
    const delivered = plan?.delivered || 0
    check(Number.isSafeInteger(ordered) && ordered > 0 && ordered <= 999999, 'Enter a positive ordered quantity.')
    check(ordered === Number(source.ordered), stale, 409)
    const remaining = ordered - delivered - Number(p.quantity)
    check(remaining >= 0, 'Delivery exceeds the remaining quantity. Reopen the challan to check deliveries.', 409)
    if (signing) check(p.delivered === delivered, stale, 409)
    if (remaining) complete = false
    Object.assign(p, { line, ordered, delivered, remaining })
  })
  for (const p of totals.values()) {
    if (p.quoteId === d.quoteId && !lines.has(p.line) && p.delivered < p.ordered) complete = false
  }
  const type = complete ? 'Full delivery' : 'Partial delivery'
  if (signing) check(d.deliveryType === type, stale, 409)
  d.deliveryType = type
}

export async function projectChallans(db, ticket, req, pdf, { handover, edit, sign, nextNumber }) {
  const key = req.query.key
  const write = req.method === 'PUT'
  const body = req.body
  const [records] = await db.execute(
    'SELECT id,revision,details FROM project_delivery_challans WHERE ticketId=? ORDER BY createdAt DESC,id',
    [ticket.id])
  const rows = []
  let saved
  for (const row of records) {
    const d = decode(row.details)
    check(d.customer.key === ticket.customer, 'The project deliveries belong to the original customer.', 409)
    if (row.id === key) saved = { challan: d, revision: row.revision }
    const status = d.receiverInk && d.deliveryInk ? 'Signed' : 'Draft'
    rows.push({ key: row.id, revision: row.revision, status, locked: Boolean(d.receiverInk || d.deliveryInk),
      number: d.number, date: d.date, quoteId: d.quoteId, quotation: d.quotation, total: d.total,
      deliveryType: d.deliveryType, items: d.items })
  }
  if (key !== undefined || pdf) check(saved, 'Project challan not found.', 404)
  if (pdf) {
    check(req.query.revision === saved.revision, stale, 409)
    const [[row]] = await db.execute('SELECT signedPdf FROM project_delivery_challans WHERE id=?', [key])
    return { ...saved, pdf: row.signedPdf }
  }
  const quotes = await quotations(db, ticket)
  const totals = progress(rows, quotes)
  const base = { ...handover(ticket, true, []), project: ticket.issue?.trim().split(/\r?\n/)[0].slice(0, 160) || 'Project',
    quotation: '', quoteId: '', order: '' }
  const revision = saved?.revision || hash([base, rows.map(row => row.revision), quotes.map(q => q.version)])
  if (!write) return { rows, quotes, progress: [...totals.values()], challan: saved?.challan || base, revision }
  check(body?.revision === revision, stale, 409)
  const d = saved?.challan || base
  const saving = body.action === 'save'
  const input = saving ? body.details : d
  check(input && (saving || saved), 'Save the challan before signing.')
  const quote = quotes.find(q => q.id === input.quoteId)
  if (body.action !== 'clear' && input.quoteId) check(quote && input.quoteVersion === quote.version, stale, 409)
  if (saving) {
    edit(d, input)
    d.key = key || randomUUID()
    d.quoteId = quote?.id || ''
    d.quotation = quote?.number || ''
    d.quoteVersion = quote?.version || ''
    quantities(d, input, totals, quote, false)
  } else {
    sign(d, body)
    if (body.action === 'sign') quantities(d, d, totals, quote, true)
  }
  const next = randomUUID()
  if (!saved) {
    d.number = await nextNumber(db)
    await db.execute('INSERT INTO project_delivery_challans (id,ticketId,challanNo,details,revision) VALUES (?,?,?,?,?)',
      [d.key, ticket.id, d.number, JSON.stringify(d), next])
  } else {
    const bytes = d.receiverInk && d.deliveryInk ? await challanPdf(d) : null
    await db.execute('UPDATE project_delivery_challans SET details=?,revision=?,signedPdf=? WHERE id=?',
      [JSON.stringify(d), next, bytes, key])
  }
  return { challan: d, revision: next }
}
