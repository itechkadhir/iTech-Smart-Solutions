import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newItem, newQuotation, quoteTotals } from '../../frontend/src/quotation.js'
import { priceRevision, pricingVersion } from '../../shared/quotationPricing.mjs'

const line = (price, fields = {}) => ({ ...newItem(), name: 'Example', price, ...fields })
const untaxed = { sgst: 0, cgst: 0 }
const current = (items, discount = '') => quoteTotals({ ...newQuotation(), items, discount })

test('new quotes reconcile the displayed split taxes across every paisa in ₹100.00–₹100.99', () => {
  assert.equal(newQuotation().pricingVersion, 3)
  for (let base = 10000; base <= 10099; base++) {
    const price = (base / 100).toFixed(2)
    const component = Math.floor((base * 9 + 50) / 100)
    const gross = base + 2 * component
    const totals = current([line(price), line(price)])
    assert.deepEqual(totals.rows.map(row => row.gross), [gross, gross], price)
    assert.equal(totals.total, '₹' + (2 * gross / 100).toFixed(2), price)
    assert.equal(totals.gst, '₹' + (4 * component / 100).toFixed(2), price)
  }
})

test('the same inputs preserve earlier UUID totals and original legacy adjustments', () => {
  const items = [line('100.03'), line('100.03')]
  const saved = { id: 'd1a98bc5-c799-4771-abb3-6b6184664b62', items }
  const legacy = { id: 'legacy-41', items, totalPaise: 23607 }
  const totals = current(items)
  assert.equal(totals.total, '₹236.06')
  assert.equal(totals.words, 'Two Hundred Thirty Six Rupees and Six Paise Only')
  assert.equal(quoteTotals(saved).total, '₹236.08')
  assert.equal(quoteTotals({ ...saved, subject: 'Updated subject' }).total, '₹236.08')
  assert.equal(quoteTotals(legacy).total, '₹236.07')
  assert.equal(quoteTotals(legacy).words, 'Two Hundred Thirty Six Rupees and Seven Paise Only')
})

test('only changes to financial inputs upgrade an earlier quotation, even if the client submits a total', () => {
  const saved = { id: 'legacy-10', items: [line('100.03')], totalPaise: 11804 }
  const edited = { ...saved, pricingVersion: 2, discount: '0.00', totalPaise: 1,
    items: [{ ...saved.items[0], id: crypto.randomUUID(), name: 'Renamed', quantity: '01', igst: 0 }] }
  const untouched = priceRevision(edited, saved)
  assert.equal(untouched.pricingVersion, 1)
  assert.equal(untouched.totalPaise, 11804)
  assert.equal(quoteTotals(untouched).total, '₹118.04')
  const changes = [{ price: '100.04' }, { quantity: '2' }, untaxed, { ...untaxed, igst: 18 },
    { inclusive: true }, { inclusiveAmount: '118.03' }]
  for (const change of changes) {
    const revised = priceRevision({ ...edited, pricingVersion: 1, items: [{ ...edited.items[0], ...change }] }, saved)
    assert.equal(revised.pricingVersion, pricingVersion)
    assert.ok(!('totalPaise' in revised))
    assert.ok(!quoteTotals(revised).error)
  }
  assert.equal(priceRevision({ ...edited, discount: '1' }, saved).pricingVersion, pricingVersion)
  assert.equal(priceRevision({ ...edited, items: [...edited.items, line('0')] }, saved).pricingVersion, pricingVersion)
  assert.equal(priceRevision(edited, saved).totalPaise, 11804)
  assert.equal(saved.items[0].price, '100.03')
})

test('version 2 discounts survive reprinting, text changes and reverting financial edits', () => {
  const items = [line('100', untaxed), line('100'), line('100', untaxed), line('0')]
  const issued = { ...newQuotation(), items, pricingVersion: 2, discount: '0.17' }
  const renamed = priceRevision({ ...issued, subject: 'Edited', pricingVersion, totalPaise: 1 }, issued)
  assert.equal(renamed.pricingVersion, 2)
  assert.equal(quoteTotals(renamed).total, '₹317.83')
  const changed = priceRevision({ ...renamed, discount: '0.18' }, issued)
  assert.equal(changed.pricingVersion, pricingVersion)
  assert.equal(quoteTotals(changed).total, '₹317.80')
  const reverted = priceRevision({ ...changed, discount: '.17' }, issued)
  assert.equal(quoteTotals(reverted).total, '₹317.83')
  assert.equal(current(items, '0.16').total, '₹317.82')
  assert.equal(current(items, '0.17').total, '₹317.81')
  assert.equal(current(items, '300').total, '₹0.00')
})

test('GST rounds once per line after multiplication, including half-paisa boundaries', () => {
  const items = [
    line('0.50', { quantity: '3' }),
    line('0.25', { sgst: 18, cgst: 0 }),
    line('0.25', { sgst: 0, cgst: 18 }),
    line('0.25', { ...untaxed, igst: 18 }),
  ]
  const totals = current(items)
  assert.deepEqual(totals.rows.map(row => row.gross), [178, 30, 30, 30])
  assert.equal(totals.gst, '₹0.43')
  assert.equal(totals.total, '₹2.68')
})

test('discount reduces each taxable base while gross amounts remain before discount', () => {
  const items = [
    line('100.04'), line('100.04'),
    line('100.04', { ...untaxed, igst: 18 }), line('100.04', untaxed),
  ]
  const totals = current(items, '0.04')
  assert.deepEqual(totals.rows.map(row => row.gross), [11804, 11804, 11805, 10004])
  assert.deepEqual(Object.fromEntries(totals.summary), {
    Subtotal: '₹400.16', Discount: '−₹0.04', 'Taxable amount': '₹400.12',
    'SGST (9%)': '₹18.00', 'CGST (9%)': '₹18.00', 'IGST (18%)': '₹18.01',
    'Grand total (INR)': '₹454.13',
  })
  assert.equal(current(items, '400.16').total, '₹0.00')
  assert.ok(current(items, '400.17').error)
})

test('a discount on another line never changes an inclusive amount or its odd-paisa split', () => {
  const items = [
    line('', { inclusiveAmount: '100.08', quantity: '4' }), line('1000', untaxed),
  ]
  const full = current(items)
  const discounted = current(items, '0.01')
  for (const totals of [full, discounted]) {
    const [row] = totals.rows
    assert.equal(row.gross, 10008)
    assert.equal(row.amount, 8481)
    assert.equal(row.price, '21.20')
    const summary = Object.fromEntries(totals.summary)
    assert.equal(summary['SGST (9%)'], '₹7.64')
    assert.equal(summary['CGST (9%)'], '₹7.63')
  }
  assert.equal(full.total, '₹1,100.08')
  assert.equal(discounted.total, '₹1,100.07')
})

test('a one-paisa discount on a reverse-priced row cannot increase split GST', () => {
  const items = [line('', { inclusiveAmount: '100.12' })]
  const original = current(items)
  const discounted = current(items, '0.01')
  assert.equal(original.gst, '₹15.27')
  assert.equal(discounted.base, '₹84.84')
  assert.equal(discounted.gst, original.gst)
  assert.equal(discounted.total, '₹100.11')
  assert.equal(discounted.rows[0].gross, 10012)
})

test('tax-inclusive unit prices on carried-forward lines keep their true gross', () => {
  const items = [line('100.08', { inclusive: true, quantity: '3' })]
  const totals = current(items)
  assert.equal(totals.rows[0].gross, 30024)
  assert.equal(totals.total, '₹300.24')
})

test('reverse pricing keeps the entered line total exact across quantities and tax methods', () => {
  for (const tax of [{ sgst: 9, cgst: 9 }, { sgst: 18, cgst: 0 }, { sgst: 0, cgst: 18 },
    { ...untaxed, igst: 18 }, untaxed]) {
    for (const quantity of ['1', '3', '101']) {
      const totals = current([line('', { ...tax, inclusiveAmount: '100.01', quantity })])
      assert.equal(totals.rows[0].gross, 10001)
      assert.equal(totals.total, '₹100.01')
    }
  }
  const items = [line('', { inclusiveAmount: '118', quantity: '3' })]
  assert.equal(current(items, '10').total, '₹106.20')
  assert.equal(current(items, '100').total, '₹0.00')
  assert.ok(current(items, '100.01').error)
})

test('new quotations reject unsupported rates and conflicting IGST and split GST', () => {
  for (const tax of [
    { sgst: 5, cgst: 0 }, { sgst: 0, cgst: -9 }, { sgst: 18, cgst: 9 },
    { ...untaxed, igst: 9 }, { sgst: 9, cgst: 0, igst: 18 }, { sgst: 0, cgst: 9, igst: 18 },
  ]) {
    assert.ok(current([line('100', tax)]).error)
    assert.ok(current([line('', { ...tax, inclusiveAmount: '118' })]).error)
  }
})

test('invalid values and unsafe amounts are rejected before producing financial totals', () => {
  for (const invalid of [
    line('1.001'), line('-1'), line('1', { quantity: '0' }), line('1', { quantity: '2.5' }),
    line('500000000000', { quantity: '2' }), line('', { inclusiveAmount: '118.001' }),
    line('', { inclusiveAmount: '9007199254740991' }),
  ]) assert.ok(current([invalid]).error)
  assert.ok(current([line('5')], '-1').error)
})
