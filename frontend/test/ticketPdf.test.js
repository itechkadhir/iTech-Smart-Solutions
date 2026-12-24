import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import pdfMake from 'pdfmake'
import { PDFDocument } from '../../backend/node_modules/pdf-lib/cjs/index.js'
import { serviceTerms } from '../src/serviceTerms.js'
import { renderTicketPdf, ticketDefinition } from '../src/ticketDefinition.js'

const ticket = {
  id: 'JOB-TEST', name: 'Test customer', date: new Date('2026-12-22T10:20:00Z'),
  requestType: 'Service request', status: 'Pending', issue: 'Current issue',
  advanceAmount: '0.00', approximateServiceCharge: '800.25',
  type: 'Individual', gst: 'hidden-gst', historyKey: 'private-key',
  products: [
    { product: 'Laptop', quantity: 1, serials: ['TEST-100'] },
    { product: 'Monitor', quantity: 2, problem: 'Display flicker' },
  ],
}
const signature = [[[5, 12], [20, 20], [25, 8]]]
const contents = (data, strokes) => ticketDefinition(data, strokes, 'logo').content

test('unsigned requests omit the signature and terms page', () => {
  for (const requestType of ['Service request', 'Product sales', 'Project', 'AMC', 'Warranty']) {
    const pdf = JSON.stringify(contents({ ...ticket, requestType }))
    assert.doesNotMatch(pdf, /Customer signature|pageBreak|Service Terms and Conditions/)
    assert.doesNotMatch(pdf, /polyline|private-key|hidden-gst|Original ticket agreement/)
    assert.match(pdf, /Display flicker/)
    assert.match(pdf, /800\.25/)
    assert.match(pdf, /"0\.00"/)
    assert.equal(pdf.includes('TEST-100'), requestType === 'Warranty')
    assert.equal(pdf.includes('Not approved'), requestType === 'Service request')
  }
})

test('edited tickets keep the signed values on page one and only terms on page two', () => {
  const originalSummary = {
    name: 'Original name', issue: 'Original issue', requestType: 'Service request',
    products: [{ product: 'Original item', quantity: 3 }], advanceAmount: '120.50',
    terms: [{ title: 'Original terms', description: 'Terms reviewed by customer' }],
  }
  const pages = contents({ ...ticket, originalSummary }, signature)
  const split = pages.findIndex(item => item.pageBreak === 'before')
  assert.ok(split > 0)
  const current = JSON.stringify(pages.slice(0, split))
  const agreement = JSON.stringify(pages.slice(split))
  assert.match(current, /Approved/)
  assert.match(current, /Current issue/)
  assert.match(current, /polyline/)
  assert.match(current, /Original values at signing/)
  assert.doesNotMatch(current, /Original terms/)
  assert.match(agreement, /Original terms/)
  assert.doesNotMatch(agreement, /Customer signature|polyline|Original values at signing/)
  for (const value of ['Original name', 'Original issue', 'Original item', '120.50']) {
    assert.ok(current.includes(value))
    assert.ok(!agreement.includes(value))
  }
  assert.doesNotMatch(agreement, /Current issue|800\.25|Display flicker|Service Visit Charges/)
})

test('edits do not alter or duplicate the terms page', () => {
  const original = { ...ticket, ticketId: ticket.id, advanceAmount: '0', terms: serviceTerms }
  const signedPage = data => JSON.stringify(contents({ ...ticket, originalSummary: data }, signature).at(-1))
  const same = signedPage(original)
  assert.match(same, /Service Terms and Conditions/)
  assert.doesNotMatch(same, /Customer signature|polyline/)
  assert.doesNotMatch(same, /Original values|Job number|Customer name|Request type|Product 1|Advance amount|Current issue/)
  const changed = signedPage({ ...original, issue: 'Earlier problem' })
  assert.equal(changed, same)
  assert.doesNotMatch(changed, /Test customer|Display flicker|800\.25/)
})

test('a signature on its own stays on page one without an empty appendix', () => {
  const page = JSON.stringify(contents({ ...ticket, originalSummary: { ...ticket, terms: [] } }, signature))
  assert.equal(page.match(/Customer signature/g)?.length, 1)
  assert.match(page, /polyline/)
  assert.doesNotMatch(page, /pageBreak|Service Terms/)
})

test('legacy tickets retain saved product text without linking an old signature to edited fields', () => {
  const pdf = JSON.stringify(contents({ ...ticket, products: undefined, product: 'Old product' }, signature))
  assert.match(pdf, /Old product/)
  assert.match(pdf, /Approved/)
  assert.doesNotMatch(pdf, /polyline/)
})

test('ticket copies omit the initial status and preserve other statuses and customer text', () => {
  const issue = 'New screen requested'
  const fresh = JSON.stringify(contents({ ...ticket, status: 'New', issue }))
  assert.ok(fresh.includes(issue))
  assert.doesNotMatch(fresh, /"Status"|"New"/)
  for (const status of ['Pending', 'Completed']) {
    const copy = JSON.stringify(contents({ ...ticket, status }))
    assert.ok(copy.includes('"Status"') && copy.includes(status))
  }
})
const resolve = createRequire(import.meta.url).resolve
const font = name => resolve('@fontsource/noto-serif/files/noto-serif-' + name + '-normal.woff')
const regular = font('latin-400')
const bold = font('latin-700')
const extended = font('latin-ext-700')
pdfMake.setUrlAccessPolicy(() => false)
pdfMake.setLocalAccessPolicy(path => [regular, bold, extended].includes(path))
pdfMake.addFonts({
  Serif: { normal: regular, bold },
  Currency: { normal: extended, bold: extended },
})
const logo = 'data:image/png;base64,' + readFileSync(new URL('../src/assets/itech-smart.png', import.meta.url)).toString('base64')
const example = {
  ...ticket, mobile: '0000000000', email: 'demo@example.test', department: 'IT',
  address: 'Example Street, Chennai', serviceCategory: 'Repair', priority: 'Normal',
  issue: 'Laptop restarts after a few minutes. Please check cooling and power supply.',
}
async function render(data, ink) {
  const pdf = await renderTicketPdf(data, ink, logo, definition => pdfMake.createPdf(definition))
  return pdf.getBuffer()
}

test('rendered tickets use one page without ink and two with a reviewed snapshot', async () => {
  const signed = { ...example, originalSummary: { ...example, terms: serviceTerms } }
  for (const [data, ink, count] of [[example, null, 1], [signed, [], 1], [signed, signature, 2], [{ ...example, originalSummary: example }, signature, 1]]) {
    const bytes = await render(data, ink)
    const doc = await PDFDocument.load(bytes)
    assert.equal(doc.getPageCount(), count)
    assert.ok(doc.getPages().every(page => Math.round(page.getHeight()) === 842))
  }
})

test('long signed requests keep the reviewed terms and signature within two pages', async () => {
  const long = { ...example, issue: example.issue.repeat(25) }
  const bytes = await render({ ...long, originalSummary: { ...long, terms: serviceTerms } }, signature)
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2)
})
