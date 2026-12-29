import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newQuotation, quoteTotals } from '../../frontend/src/quotation.js'

const draft = newQuotation()
const quote = (items, discount = '') => quoteTotals({ ...draft, items, discount })
const rates = [
  { sgst: 0, cgst: 0 },
  { sgst: 9, cgst: 0 },
  { sgst: 0, cgst: 9 },
  { sgst: 9, cgst: 9 },
  { sgst: 18, cgst: 0 },
  { sgst: 0, cgst: 18 },
  { sgst: 0, cgst: 0, igst: 18 },
]

// All values in the sweep are small integers in paise. Derive the expected
// figures independently of the quotation parser, GST and currency helpers.
const decimal = n => Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0')
const nearest = (n, d) => Math.floor((2 * n + d) / (2 * d))

for (const method of rates) {
  const { sgst, cgst, igst = 0 } = method
  const rate = sgst + cgst + igst
  const forwardTax = base => nearest(sgst * base, 100) + nearest(cgst * base, 100) + nearest(igst * base, 100)
  test('quotation price boundaries for SGST ' + sgst + '%, CGST ' + cgst + '%, IGST ' + igst + '%', () => {
    // Cover a full rounding period for 9%, 18%, and both reverse rates.
    for (let entered = 0; entered <= 118; entered++) {
      for (const quantity of ['1', '3', '7']) {
        const context = decimal(entered) + ' at quantity ' + quantity
        const line = { ...method, quantity, price: decimal(entered) }
        const base = entered * Number(quantity)
        const gross = base + forwardTax(base)
        const inclusive = { ...method, quantity, inclusiveAmount: decimal(entered) }
        const net = nearest(entered * 100, 100 + rate)
        for (const discount of entered ? [0, 1] : [0]) {
          const forward = quote([line], decimal(discount))
          assert.equal(forward.rows[0].gross, gross, context)
          assert.equal(forward.total, '₹' + decimal(base - discount + forwardTax(base - discount)), context)

          const reverse = quote([inclusive], decimal(discount))
          const taxable = net - discount
          const tax = discount ? nearest(taxable * rate, 100) : entered - net
          assert.equal(reverse.rows[0].gross, entered, context)
          assert.equal(reverse.rows[0].price, decimal(nearest(net, Number(quantity))), context)
          assert.equal(reverse.base, '₹' + decimal(taxable), context)
          assert.equal(reverse.gst, '₹' + decimal(tax), context)
          assert.equal(reverse.total, '₹' + decimal(taxable + tax), context)
          if (sgst && cgst) {
            const breakdown = Object.fromEntries(reverse.summary)
            assert.equal(breakdown['SGST (9%)'], '₹' + decimal(Math.ceil(tax / 2)), context)
            assert.equal(breakdown['CGST (9%)'], '₹' + decimal(Math.floor(tax / 2)), context)
          }
        }
      }
    }
  })
}

test('a larger discount never raises the grand total when only the middle product is taxed', () => {
  const paise = value => Number(value.replace(/[₹,.]/g, ''))
  const untaxed = { quantity: '1', price: '100.00', sgst: 0, cgst: 0 }
  const split = { ...untaxed, sgst: 9, cgst: 9 }
  for (const middle of [split, { ...split, price: '151.25' }, { ...split, inclusiveAmount: '118.01' }]) {
    const items = [untaxed, middle, untaxed]
    let previous = quote(items)
    for (let discount = 1; discount <= 100; discount++) {
      const current = quote(items, decimal(discount))
      assert.ok(paise(current.total) <= paise(previous.total),
        'Discount ₹' + decimal(discount - 1) + ' → ₹' + decimal(discount) +
        ' raised the total from ' + previous.total + ' to ' + current.total)
      previous = current
    }
  }
})

test('a 25% discount is shared between inclusive, exclusive and untaxed lines before GST', () => {
  const items = [
    { quantity: '3', inclusiveAmount: '118.00', sgst: 9, cgst: 9 },
    { quantity: '2', price: '25.00', sgst: 0, cgst: 0, igst: 18 },
    { quantity: '1', price: '50.00', sgst: 0, cgst: 0 },
  ]
  const discounted = quote(items, '50.00')
  assert.deepEqual(discounted.rows.map(row => row.gross), [11800, 5900, 5000])
  assert.deepEqual(Object.fromEntries(discounted.summary), {
    Subtotal: '₹200.00', Discount: '−₹50.00', 'Taxable amount': '₹150.00',
    'SGST (9%)': '₹6.75', 'CGST (9%)': '₹6.75', 'IGST (18%)': '₹6.75',
    'Grand total (INR)': '₹170.25',
  })
  assert.equal(discounted.words, 'One Hundred Seventy Rupees and Twenty Five Paise Only')
  assert.equal(quote(items, '200').words, 'Zero Rupees Only')
  assert.ok(quote(items, '200.01').error)
})

test('inclusive totals and words keep the last paisa across Indian numbering boundaries', () => {
  for (const [inclusiveAmount, formatted, words] of [
    ['0.01', '₹0.01', 'Zero Rupees and One Paisa Only'],
    ['1.00', '₹1.00', 'One Rupee Only'],
    ['1.01', '₹1.01', 'One Rupee and One Paisa Only'],
    ['100000.01', '₹1,00,000.01', 'One Lakh Rupees and One Paisa Only'],
    ['10000000.01', '₹1,00,00,000.01', 'One Crore Rupees and One Paisa Only'],
  ]) {
    const totals = quote([{ quantity: '3', inclusiveAmount, sgst: 9, cgst: 9 }])
    assert.equal(totals.total, formatted)
    assert.equal(totals.words, words)
  }
})
