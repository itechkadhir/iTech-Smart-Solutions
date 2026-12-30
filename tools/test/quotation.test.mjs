import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newItem, newQuotation, quoteTotals } from '../../frontend/src/quotation.js'
import { quotationDefinition } from '../../frontend/src/quotationDefinition.js'

const item = (price, quantity = 1, sgst = 9, cgst = 9) => ({
  ...newItem(), name: 'Example', price, quantity: String(quantity), sgst, cgst,
})

test('quotation applies discount before split GST', () => {
  const quote = { items: [item('75000'), item('18500', 2), item('8250', 4)], discount: '7250' }
  const totals = quoteTotals(quote)
  assert.equal(totals.base, '₹1,37,750.00')
  assert.equal(totals.total, '₹1,62,545.00')
  assert.deepEqual(totals.summary.slice(3, 5), [['SGST (9%)', '₹12,397.50'], ['CGST (9%)', '₹12,397.50']])
})

test('product amounts reverse tax before calculating unit prices independently', () => {
  const items = [
    { ...item('', 2), inclusiveAmount: '2360' },
    { ...item('', 3, 18, 0), inclusiveAmount: '354' },
    item('50', 1, 0, 0),
  ]
  const totals = quoteTotals({ items })
  assert.deepEqual(totals.rows.map(row => row.price), ['1000.00', '100.00', '50'])
  assert.equal(totals.base, '₹2,350.00')
  assert.equal(totals.total, '₹2,764.00')
  assert.equal(quoteTotals({ items: items.slice(0, 1), discount: '100' }).total, '₹2,242.00')
  for (const [sgst, cgst] of [[9, 9], [18, 0], [0, 18], [0, 0], [9, 0]]) {
    const row = { ...item('', 3, sgst, cgst), inclusiveAmount: '100.01' }
    assert.equal(quoteTotals({ items: [row] }).total, '₹100.01')
    assert.ok(quoteTotals({ items: [{ ...row, inclusiveAmount: '12.345' }] }).error)
  }
})

test('mixed rates, zero tax and discounted lines', () => {
  const items = [item('100', 1, 18, 0), item('100', 1, 0, 18), item('100', 1, 0, 0)]
  const totals = quoteTotals({ items, discount: '30' })
  assert.equal(totals.total, '₹302.40')
  assert.deepEqual(totals.summary.slice(3, 5), [['SGST (18%)', '₹16.20'], ['CGST (18%)', '₹16.20']])
  assert.equal(quoteTotals({ items, discount: '300' }).total, '₹0.00')
  assert.ok(quoteTotals({ items, discount: '301' }).error)
  for (const invalid of [item('-1'), item('10.005'), item('5', 0), item('5', 1.5)]) {
    assert.ok(quoteTotals({ items: [invalid] }).error)
  }
})

test('quotation PDF shows each gross amount before the quotation discount', () => {
  const q = { ...newQuotation(), discount: '100', items: [
    { ...item('1000', 2), hsn: '01234567' }, { ...item('', 3, 18, 0), inclusiveAmount: '100.01' }, item('50', 1, 0, 0),
  ] }
  const rows = quotationDefinition(q, quoteTotals(q), {}).content[4].table.body
  assert.equal(rows[0].at(-1).text.join('').includes('Amount incl. GST'), true)
  assert.deepEqual(rows.slice(1).map(row => row.at(-1).text), ['2,360.00', '100.01', '50.00'])
  assert.equal(rows[0][2].text, 'HSN Code')
  assert.deepEqual(rows.slice(1).map(row => row[2].text), ['01234567', '', ''])
  assert.equal(rows[1][4].text, '1,000.00')
  assert.deepEqual(rows.map(row => row.slice(5, -1).map(cell => cell.text)), [
    ['SGST (9%, 18%)', 'CGST (9%)'],
    ['9%\n180.00', '180.00'],
    ['18%\n15.26', '—'],
    ['—', '—'],
  ])
})

test('quotation PDF uses applicable rate headings and preserves paise, zero and untaxed rows', () => {
  const cells = (items, options) => {
    const q = { ...newQuotation(), items, ...options }
    return quotationDefinition(q, quoteTotals(q), {}).content[4].table.body
      .map(row => row.slice(5, -1).map(cell => cell.text))
  }
  assert.deepEqual(cells([{ ...item('0.30', 3), inclusive: true }], { id: 'legacy-1', pricingVersion: undefined }),
    [['SGST (9%)', 'CGST (9%)'], ['0.09', '0.06']])
  const interstate = { ...item('100', 1, 0, 0), igst: 18 }
  assert.deepEqual(cells([interstate]), [['IGST (18%)'], ['18.00']])
  assert.deepEqual(cells([item('50', 1, 0, 0)]), [['GST (0%)'], ['0.00']])
  assert.deepEqual(cells([{ ...item(''), inclusiveAmount: '0.30' }, interstate, item('0')]), [
    ['SGST (9%)', 'CGST (9%)', 'IGST (18%)'],
    ['0.03', '0.02', '—'], ['—', '—', '18.00'], ['0.00', '0.00', '—'],
  ])
})

test('quotation PDF shows references, black text and tax split without designation', () => {
  const q = { ...newQuotation(), subject: 'Setup', reference: 'Example reference', designation: 'Director', items: [item('100')] }
  const { content, defaultStyle } = quotationDefinition(q, quoteTotals(q), {qr:'example'})
  assert.equal(defaultStyle.color,'black')
  assert.equal(content[0].columns[0].image,'logo')
  const [customer, , details] = content[2].table.body[0]
  assert.equal(customer.fillColor, '#f1f6fc')
  assert.equal(details.fillColor, customer.fillColor)
  assert.ok(content[4].table.body[0].every(cell => cell.fillColor === '#1e4569' && cell.color === 'white'))
  const legacy = structuredClone(q)
  delete legacy.items[0].hsn
  const original = quotationDefinition(legacy, quoteTotals(legacy), {}).content[4].table.body[0]
  assert.deepEqual(original.slice(4, -1).map(cell => cell.text), ['SGST (9%)', 'CGST (9%)'])
  assert.ok(original.every(cell => cell.fillColor === '#c3daf1'))
  const summary = content[5].columns[1]
  assert.equal(summary.layout.fillColor(summary.table.body.length - 1), '#c3daf1')
  for (const { layout } of [content[2], content[4], summary]) {
    assert.equal(layout.hLineColor(), '#799aba')
    assert.equal(layout.vLineColor(), '#799aba')
  }
  const right = JSON.stringify(details)
  assert.equal(content[5].columns[0].text, '')
  for (const hidden of ['Payment Terms', 'Notes', q.terms, q.notes]) {
    assert.ok(!JSON.stringify(content).includes(JSON.stringify(hidden)))
  }
  for (const value of [q.number, q.reference]) assert.ok(right.includes(value))
  assert.equal(content[3].columns[1].text,q.subject)
  assert.equal(content[4].table.headerRows, 1)
  assert.ok(!JSON.stringify(content).includes('Director'))
  assert.deepEqual(content[5].columns[1].table.body.map(row=>row[0].text),
    ['Subtotal','Discount','Taxable Amount','CGST (9%)','SGST (9%)','Grand Total'])
})

test('IGST keeps inclusive totals precise and applies discounts before tax', () => {
  const line = {...item('100',2,0,0),igst:18}
  assert.equal(quoteTotals({items:[line]}).rows[0].gross,23600)
  const discounted = quoteTotals({items:[line],discount:'50'})
  assert.equal(discounted.total,'₹177.00')
  assert.deepEqual(discounted.summary[3],['IGST (18%)','₹27.00'])
  assert.equal(quoteTotals({items:[{...line,inclusiveAmount:'100.01'}]}).total,'₹100.01')
})
