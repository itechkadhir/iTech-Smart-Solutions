import { randomUUID } from 'node:crypto'
import { sendTerms } from './termsPdf.js'
import { requestLabel, serviceLabel } from '../shared/recordOptions.mjs'
import { ticketProducts } from './products/tickets.js'
import { transaction, ticketVersion } from './recordVersions.js'
import { financialYear } from './ticketRequests.js'
import { check, text, decode, digest, validateInk } from './signing/validation.js'
import { agreementRecipient, receiptAttachment, sendReceipt } from './signing/mail.js'
import { invite, signingSetup, warrantyCustomer, warrantyVersion } from './warrantySigning.js'
import { receiptPdf, receiptTerms, receiptTermsHash, warrantyPdf } from './receiptPdf.js'
import { amcCoverage } from './amcCoverage.js'
import { callDate, coverageNote } from '../frontend/src/amcCoverage.js'

const stale = 'The ticket or receipt changed. Close and reopen the receipt.'

// A handover records custody. Even a current contract may exclude this product or repair.
async function receiptException(db, ticket, createdAt) {
  const amc = await amcCoverage(db, ticket, true)
  const reference = [
    'AMC coverage exceptions',
    amc.number,
    amc.start && 'From ' + amc.start,
    amc.expiry && 'Until ' + amc.expiry,
  ].filter(Boolean).join(' · ')
  const notice = {
    reference,
    note: coverageNote(amc, callDate(createdAt)),
    terms: 'The signed AMC takes precedence for coverage, service hours and payment. ' +
      'Clause 11 does not apply to covered work. No minimum service or inspection charge is due for that work. ' +
      'Charges outside coverage require prior customer approval. Collection, identity and physical condition requirements still apply.',
    termsHash: receiptTermsHash(),
  }
  return { ...notice, revision: digest(JSON.stringify(notice)).toString('hex') }
}

async function nextNumber(db) {
  const year = financialYear()
  await db.execute('INSERT INTO product_receipt_sequences (yearStart,lastNumber) VALUES (?,1) ON DUPLICATE KEY UPDATE lastNumber=lastNumber+1', [year])
  const [[row]] = await db.execute('SELECT lastNumber FROM product_receipt_sequences WHERE yearStart=?', [year])
  return 'PRN-' + year + '-' + (year + 1) + '/' + String(row.lastNumber).padStart(4, '0')
}

async function load(db, id, includePdf) {
  const [[ticket]] = await db.execute('SELECT * FROM tickets WHERE id=? AND archivedAt IS NULL FOR UPDATE', [id])
  check(ticket, 'Ticket not found.', 404)
  check(requestLabel(ticket.requestType) === 'Service', 'Receipts are available for service tickets only.', 409)
  const [[saved]] = await db.execute('SELECT revision,details,emailedAt' + (includePdf ? ',signedPdf' : '') +
    ' FROM product_receipts WHERE ticketId=?', [id])
  const { customer: key, type, name, contact, mobile, email, address } = ticket
  const customer = { key, type, name, contact: contact || name, mobile, email, address }
  if (saved) {
    const { delivery, invitation, ...receipt } = decode(saved.details)
    check(receipt.customer.key === key && receipt.ticketId === ticket.id,
      'This receipt belongs to the original ticket and customer.', 409)
    // Never reinterpret a previously collected signature as warranty consent.
    if (receipt.service === 'Warranty' && !receipt.customerInk && !receipt.engineerInk && !receipt.warrantyVersion) {
      receipt.warrantyVersion = warrantyVersion
      receipt.invoiceDate = ticket.invoiceDate
    }
    // Refresh unsigned drafts only. The first signature fixes the terms for both signers,
    // including legacy receipts that were signed without an AMC exception.
    if (receipt.service === 'AMC' && !receipt.customerInk && !receipt.engineerInk) {
      receipt.amcException = await receiptException(db, ticket, receipt.createdAt)
    }
    return { receipt, invitation, revision: saved.revision, emailedAt: delivery?.sentAt || saved.emailedAt, delivery, pdf: saved.signedPdf }
  }
  const products = await ticketProducts(db, ticket)
  const [[profile]] = await db.execute('SELECT whatsapp FROM customers WHERE customer=? AND mobile=?', [key, mobile])
  const warranty = serviceLabel(ticket.requestType) === 'Warranty'
  const items = (products.length ? products : [{}]).map(p => ({
    ...(warranty && { product: p.product, model: p.model }),
    brand: p.brand || '',
    description: [p.product, p.model, p.quantity > 1 && 'Qty ' + p.quantity,
      serviceLabel(ticket.requestType) === 'On-Call Service' && p.problem].filter(Boolean).join(' · '),
    problem: (serviceLabel(ticket.requestType) !== 'On-Call Service' && p.problem) || ticket.issue,
    serial: p.serials?.join(', ') || '', accessories: '', condition: '',
  }))
  return {
    revision: ticketVersion(ticket, products),
    receipt: { ticketId: ticket.id, customer, service: serviceLabel(ticket.requestType),
      ...(serviceLabel(ticket.requestType) === 'AMC' && { amcException: await receiptException(db, ticket, new Date()) }),
      ...(warranty && { warrantyVersion, invoiceDate: ticket.invoiceDate }),
      whatsapp: profile?.whatsapp || '', engineer: '', items },
  }
}

function update(receipt, body) {
  const { action, role } = body
  check(!receipt.customerInk || !receipt.engineerInk, 'The signed receipt is final.', 409)
  if (action === 'save') {
    check(!receipt.customerInk && !receipt.engineerInk, 'Clear the signature before editing.', 409)
    check(Array.isArray(body.items) && body.items.length && body.items.length <= 50, 'Enter 1 to 50 products.')
    receipt.engineer = text(body.engineer, 120, 'the service engineer name', false)
    receipt.whatsapp = text(body.whatsapp, 50, 'the WhatsApp number', false)
    const metadata = description => {
      const original = receipt.warrantyVersion && receipt.items.find(item => item.description === description)
      if (original) return { product: original.product, brand: original.brand, model: original.model }
    }
    receipt.items = body.items.map(item => ({
      ...metadata(item?.description),
      ...(item?.brand !== undefined && { brand: text(item.brand, 255, 'the brand name', false) }),
      description: text(item?.description, 3000, 'the product description', false),
      problem: text(item?.problem, 5000, 'the reported problem', false),
      serial: text(item?.serial, 1000, 'the serial number', false),
      accessories: text(item?.accessories, 1000, 'the accessories', false),
      condition: text(item?.condition, 1000, 'the physical condition', false),
    }))
    return
  }
  check(receipt.number && ['customer', 'engineer'].includes(role), 'Save the receipt before signing.')
  const key = role + 'Ink'
  if (action === 'clear') {
    check(receipt[key], 'No signature to clear.')
    delete receipt[key]
    return
  }
  check(action === 'sign' && !receipt[key], 'Invalid signature request.')
  check(role !== 'engineer' || receipt.engineer, 'Enter the service engineer name before signing.')
  check(body.consent === true, 'Confirm the receipt before signing.')
  const warranty = role === 'customer' && receipt.warrantyVersion
  if (warranty) check(warranty === warrantyVersion && body.warrantyVersion === warranty,
    'Review and accept the current warranty terms before signing.', 409)
  if (receipt.amcException) {
    check(body.amcRevision === receipt.amcException.revision && receipt.amcException.termsHash === receiptTermsHash(),
      'AMC receipt terms changed. Reopen the receipt and review the coverage exceptions before signing.', 409)
  }
  receipt[key] = {
    ...(receipt.amcException && { amcRevision: receipt.amcException.revision, consent: true }),
    name: role === 'engineer' ? receipt.engineer : text(body.name, 255, 'the customer name'),
    sealed: role === 'engineer' && body.sealed === true,
    signedAt: new Date().toISOString(), strokes: validateInk(body.strokes),
  }
}

export function registerReceipts(app, db, publicCheck, warranty = {}) {
  app.locals.warranty = warranty
  async function read(id, handler, includePdf = false) {
    return transaction(db, async connection => {
      const state = await load(connection, id, includePdf)
      const pending = state.invitation
      if (pending && (!(Date.parse(pending.expiresAt) > Date.now()) || pending.origin !== warranty.origin?.())) {
        delete state.invitation
      }
      return handler(connection, state)
    })
  }
  warranty.customer = warrantyCustomer((id, handler) => read(id, handler).catch(error => {
    if (error.status === 404 || error.status === 409) check(false, undefined, 410)
    throw error
  }), save, finalize)

  // Commit both signatures before attempting email, including when the
  // customer completes an emailed request after the engineer has signed.
  async function finalize(result) {
    const { receipt } = result
    if (receipt.customerInk && receipt.engineerInk && receipt.customer.email) {
      try {
        return await read(receipt.ticketId, (connection, state) => {
          check(state.revision === result.revision, stale, 409)
          return emailReceipt(connection, state, true)
        }, true)
      } catch (error) {
        result.emailError = error.safe ? error.message : 'Email could not be confirmed. Check Sent mail before retrying.'
      }
    }
    return result
  }

  function staffState({ receipt, revision, emailedAt, delivery, invitation, emailError }) {
    return { receipt, revision, emailedAt, delivery, emailError, pendingUntil: invitation?.expiresAt,
      ...(receipt.warrantyVersion && !receipt.customerInk && !warranty.origin?.() && { signingSetup }) }
  }
  const path = '/api/tickets/:id/receipt'
  app.get('/api/warranty-terms', (_, res) => sendTerms(res, warrantyPdf))
  app.get('/api/product-receipt-terms', (_, res) => sendTerms(res, receiptTerms))
  function route(method, suffix, handler) {
    app[method](path + suffix, async (req, res) => {
      res.set('Cache-Control', 'no-store')
      try {
        let result = await read(req.params.id, async (connection, state) => {
          if (method !== 'get' || suffix) {
            check((method === 'get' ? req.query.revision : req.body?.revision) === state.revision, stale, 409)
          }
          return handler(connection, state, req.body)
        }, suffix === '/pdf' || suffix === '/email')
        if (method === 'put' && req.body.action === 'sign') result = await finalize(result)
        if (suffix === '/pdf') {
          const filename = result.receipt.number.replace('/', '-') + '.pdf'
          res.set('Content-Disposition', (req.query.download ? 'attachment' : 'inline') + '; filename="' + filename + '"')
          return res.type('application/pdf').send(result.pdf || await receiptPdf(result.receipt))
        }
        res.json(staffState(result))
      } catch (error) {
        if (error.safe) publicCheck(false, error.message, error.status)
        throw error
      }
    })
  }
  route('get', '', (_, state) => state)
  route('get', '/pdf', (_, state) => {
    check(state.receipt.number, 'Save the receipt first.', 409)
    return state
  })
  route('post', '/warranty', async (connection, state, body) => {
    const { receipt, invitation } = state
    check(receipt.warrantyVersion === warrantyVersion && receipt.number && !receipt.customerInk,
      'Save an unsigned warranty receipt first.', 409)
    check(body.action === 'invite' || body.action === 'revoke')
    if (body.action === 'invite') {
      check(!invitation, 'Cancel the pending email request before sending again.', 409)
      agreementRecipient(receipt.customer.email)
      state.invitation = await invite(receipt, warranty.origin?.(), app.locals.warrantyTransport)
    } else {
      delete state.invitation
    }
    state.revision = randomUUID()
    await connection.execute('UPDATE product_receipts SET revision=?, details=? WHERE ticketId=?',
      [state.revision, JSON.stringify({ ...receipt, invitation: state.invitation }), receipt.ticketId])
    return state
  })
  route('put', '', save)
  async function save(connection, { receipt, invitation }, body, channel = 'device') {
    update(receipt, body)
    if (body.action === 'save' || receipt.customerInk) invitation = undefined
    if (body.action === 'sign' && body.role === 'customer' && receipt.warrantyVersion) {
      Object.assign(receipt.customerInk, { warrantyVersion, channel, consent: true })
    }
    if (body.action === 'clear' && !receipt.customerInk && !receipt.engineerInk && receipt.service === 'Warranty') {
      receipt.warrantyVersion = warrantyVersion
    }
    if (body.action === 'clear' && receipt.service === 'AMC') {
      const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id=?', [receipt.ticketId])
      receipt.amcException = await receiptException(connection, ticket, receipt.createdAt)
    }
    const revision = randomUUID()
    if (!receipt.number) {
      receipt.number = await nextNumber(connection)
      receipt.createdAt = new Date().toISOString()
      await connection.execute('INSERT INTO product_receipts (ticketId,receiptNo,revision,details) VALUES (?,?,?,?)',
        [receipt.ticketId, receipt.number, revision, JSON.stringify(receipt)])
    } else {
      const pdf = receipt.customerInk && receipt.engineerInk ? await receiptPdf(receipt) : null
      await connection.execute('UPDATE product_receipts SET revision=?, details=?, signedPdf=? WHERE ticketId=?',
        [revision, JSON.stringify({ ...receipt, invitation }), pdf, receipt.ticketId])
    }
    return { receipt, revision, invitation }
  }
  async function emailReceipt(connection, { receipt, pdf, emailedAt, revision }, automatic) {
    check(pdf && receipt.customerInk && receipt.engineerInk, 'Both signatures are required before sending.', 409)
    check(!emailedAt, 'This receipt has already been emailed.', 409)
    agreementRecipient(receipt.customer.email)
    await (app.locals.sendReceipt ?? sendReceipt)(receipt, pdf)
    const sent = new Date()
    const delivery = { ...receiptAttachment(receipt.number), automatic, sentAt: sent.toISOString() }
    await connection.execute('UPDATE product_receipts SET emailedAt=?, details=? WHERE ticketId=?',
      [sent, JSON.stringify({ ...receipt, delivery }), receipt.ticketId])
    return { receipt, revision, emailedAt: sent, delivery }
  }
  route('post', '/email', (connection, state) => emailReceipt(connection, state, false))
}
