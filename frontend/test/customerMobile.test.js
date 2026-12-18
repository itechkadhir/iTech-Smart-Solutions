import assert from 'node:assert/strict'
import test from 'node:test'
import {
  findCustomersByMobile,
  matchesMobile,
  phoneDigits,
} from '../src/customers.js'

test('mobile search accepts partial numbers and common Indian prefixes', () => {
  for (const value of [
    '98765',
    '+91 98765-43210',
    '09876543210',
    '00919876543210',
  ]) {
    assert.ok(matchesMobile('98765 43210', phoneDigits(value)))
  }
  assert.ok(matchesMobile('+91 98765-43210', '9876543210'))
  assert.equal(matchesMobile('9876543210', '449876543210'), false)
  assert.equal(matchesMobile('', '9876'), false)
  assert.equal(matchesMobile('9876543210', phoneDigits('---')), false)
})

test('matches only mobile numbers and keeps all customers sharing a number', () => {
  const first = { name: 'Example North', mobile: '9876543210' }
  const second = {
    name: 'Example South',
    mobile: '+91 98765 43210',
    hiddenFromHistory: 1,
  }
  const unrelated = { name: 'Other', mobile: '', customer: '9876543210' }
  const customers = [first, second, unrelated]
  assert.deepEqual(findCustomersByMobile(customers, '98765'), [
    first,
    second,
  ])
  assert.deepEqual(findCustomersByMobile(customers, '98765', 'south'), [
    second,
  ])
  assert.deepEqual(findCustomersByMobile(customers, '111'), [])
})
