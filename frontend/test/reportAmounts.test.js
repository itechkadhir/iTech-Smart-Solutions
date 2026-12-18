import assert from 'node:assert/strict'
import test from 'node:test'
import { reportAmounts } from '../src/reportAmounts.js'

test('GST is added to both totals only when selected', () => {
  assert.deepEqual(reportAmounts('1200', true), {
    base: '₹1,200.00',
    gst: '₹216.00',
    total: '₹1,416.00',
    words: 'One Thousand Four Hundred Sixteen Rupees Only',
  })

  const untaxed = reportAmounts('1200', false)
  assert.equal(untaxed.gst, '')
  assert.equal(untaxed.total, untaxed.base)
  assert.equal(untaxed.words, 'One Thousand Two Hundred Rupees Only')
})

test('GST rounds once to the nearest paise', () => {
  assert.equal(reportAmounts('0.25', true).total, '₹0.30')
  assert.equal(reportAmounts('0.24', true).total, '₹0.28')
  assert.equal(reportAmounts('0.85', true).words, 'One Rupee Only')
  assert.equal(
    reportAmounts('100.01', true).words,
    'One Hundred Eighteen Rupees and One Paisa Only',
  )
})

test('report amounts follow Indian digit grouping', () => {
  const amount = reportAmounts('12345678.90', false)
  assert.equal(amount.total, '₹1,23,45,678.90')
  assert.equal(
    amount.words,
    'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Ninety Paise Only',
  )
})

test('blank charges are optional and distinct from zero or invalid amounts', () => {
  assert.equal(reportAmounts('', true).total, '')
  assert.equal(reportAmounts('0', false).words, 'Zero Rupees Only')
  for (const invalid of ['-1', '0.005', 'abc', '1e3', '999999999999999999']) {
    assert.equal(reportAmounts(invalid, true), null)
  }
})
