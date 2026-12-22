import test from 'node:test'
import assert from 'node:assert/strict'
import { reportView } from '../src/signing/reportView.js'
import { reportDefinition } from '../src/reportDefinition.js'
import { reportPricing, newReportProduct, pricedAmounts } from '../src/reportPricing.js'
import { snapshotOf } from '../../backend/signing/snapshot.js'

const ticket = {
  name: 'Fixture',
  products: [
    { id: 1, product: 'Laptop', quantity: 1 },
    { id: 2, product: 'Router', quantity: 2 },
  ],
}
const legacy = {
  date: '2026-12-22', serial: 'LAB', product: 'Laptop', serviceType: '', action: '',
  recommendation: '', charges: '100', includeGST: false, engineer: 'other', otherEngineer: '',
}

test('PDF, local and remote consent keep the same quantities, blank prices and explicit zero', () => {
  const pricing = reportPricing(legacy, ticket.products)
  pricing.products[0].price = '0'
  pricing.extraProducts = [
    { ...newReportProduct(1), name: 'Cable', price: '10' },
    { ...newReportProduct(2), name: 'Adapter' },
  ]
  for (const report of [legacy, { ...legacy, pricing }]) {
    const amounts = pricedAmounts(report)
    const local = reportView(ticket, report, amounts)
    const { snapshot } = snapshotOf({ ...ticket, details: report })
    assert.deepEqual(snapshot, local)
    const rows = reportDefinition(ticket, report, amounts, '', [])
      .content.find(node => node.table?.headerRows).table.body.slice(1)
    assert.deepEqual(snapshot.amounts.lines.map(line => [line.name, line.quantity]),
      rows.map(row => [row[0].text, Number(row[1].text)]))
    assert.equal(snapshot.amounts.lines[1].unit, '—')
    assert.equal(snapshot.amounts.lines[0].unit, report.pricing ? '₹0.00' : '—')
    assert.equal(snapshot.amounts.total, report.pricing ? '₹110.00' : '₹100.00')
  }
})

test('mixed report text keeps script runs and the original text', () => {
  const name = 'iTech தமிழ் हिन्दी'
  const pdf = reportDefinition({ name }, legacy, pricedAmounts(legacy), '', [])
  const text = pdf.content.find(node => node.table).table.body[0][2].text
  assert.equal(text.map(run => run.text ?? run).join(''), name)
  assert.deepEqual(text.filter(run => run.font).map(run => run.font), ['Tamil', 'Devanagari'])
})
