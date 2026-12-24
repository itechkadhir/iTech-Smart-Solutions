import assert from 'node:assert/strict'
import test from 'node:test'
import { ticketDefinition } from '../src/ticketDefinition.js'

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

test('every saved request type can print without approval and keeps a blank signature line', () => {
  for (const requestType of ['Service request', 'Product sales', 'Project', 'AMC', 'Warranty']) {
    const pdf = JSON.stringify(contents({ ...ticket, requestType }))
    assert.match(pdf, /Customer signature/)
    assert.match(pdf, /"type":"line"/)
    assert.doesNotMatch(pdf, /polyline|private-key|hidden-gst|Original ticket agreement/)
    assert.match(pdf, /Display flicker/)
    assert.match(pdf, /800\.25/)
    assert.match(pdf, /"0\.00"/)
    assert.equal(pdf.includes('TEST-100'), requestType === 'Warranty')
    assert.equal(pdf.includes('Not approved'), requestType === 'Service request')
  }
})

test('only the original agreement contains the signature and reviewed terms', () => {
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
  assert.doesNotMatch(current, /polyline|Original issue/)
  for (const value of ['Original name', 'Original issue', 'Original item', '120.50', 'Original terms', 'polyline'])
    assert.ok(agreement.includes(value))
  assert.doesNotMatch(agreement, /Current issue|800\.25|Display flicker|Service Visit Charges/)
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
