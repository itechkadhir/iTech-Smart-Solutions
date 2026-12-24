import assert from 'node:assert/strict'
import test from 'node:test'
import { quotationLine, quotationAmounts, quotationNumber, quotationDay } from '../../shared/reports/quotation.mjs'
import { quotationDefinition } from '../src/quotationDefinition.js'

test('quotation day changes at midnight in India, including leap day', () => {
  assert.equal(quotationDay(Date.parse('2028-02-28T18:29:59Z')), '2028-02-28')
  assert.equal(quotationDay(Date.parse('2028-02-28T18:30:00Z')), '2028-02-29')
})

const line = { name: 'Laptop', price: '500', quantity: 2, inclusive: false, sgst: 9, cgst: 9 }

test('quotation uses per-unit totals in either direction and multiplies quantity only once', () => {
  const expected = { price: 50000, inclusive: 59000, base: 100000, sgst: 9000, cgst: 9000, total: 118000 }
  assert.deepEqual(quotationLine(line), expected)
  assert.deepEqual(quotationLine({ ...line, inclusive: true, price: '590' }), expected)
  const taxFree = { ...line, sgst: 0, cgst: 0, price: '0.50' }
  assert.equal(quotationAmounts([line, taxFree]).total, 118100)
  assert.equal(quotationLine({ ...line, cgst: 18, sgst: 0 }).cgst, 18000)
  assert.equal(quotationLine({ ...line, sgst: 18, cgst: 0 }).sgst, 18000)
})

test('inclusive unit rounding reconciles with the two tax amounts to the paisa', () => {
  for (let cents = 0; cents < 1000; cents++) {
    const price = (cents / 100).toFixed(2)
    const row = quotationLine({ ...line, price, inclusive: true, quantity: 3 })
    assert.equal(row.inclusive, cents)
    assert.equal(row.base + row.cgst + row.sgst, cents * 3)
  }
})

test('invalid amounts, tax combinations, quantities and oversized quotations fail', () => {
  for (const patch of [
    { quantity: 0 }, { quantity: 1.5 }, { quantity: 2 ** 32 }, { sgst: 18 }, { cgst: 12 },
    { price: '1.234' }, { price: '-5' }, { price: '' }, { price: 500 }, { price: '1e5' },
    { inclusive: 'false' }, { price: '90000000000', quantity: 100000 },
  ]) assert.equal(quotationLine({ ...line, ...patch }), null)
  assert.equal(quotationAmounts([]), null)
  assert.equal(quotationAmounts(Array(101).fill(line)), null)
})

test('quotation PDF includes the saved number, lines, unit total and grand total', () => {
  assert.equal(quotationNumber(1234567), 'Q-1234567')
  const pdf = quotationDefinition({
    id: 8, name: 'Test customer', created: 1700000000000, products: [line],
    subject: 'Equipment', reference: 'RFQ-23', validUntil: '2028-01-19',
  }, 'logo')
  assert.equal(pdf.info.title, 'Quotation Q-000008')
  assert.equal(pdf.content[0].columns[1].image, 'logo')
  const body = JSON.stringify(pdf.content).replaceAll('\u200b', '')
  assert.ok(body.indexOf('Equipment') < body.indexOf('RFQ-23'))
  assert.ok(body.indexOf('RFQ-23') < body.indexOf('Quotation No.'))
  assert.ok(body.includes('19 Jan 2028'))
  assert.ok(JSON.stringify(pdf.footer(1, 1)).includes('AUTHORIZED SIGNATURE'))
  for (const value of ['Test customer', 'Laptop', '500.00', '590.00', '1,180.00', '90.00']) {
    assert.ok(body.includes(value), value)
  }
})

