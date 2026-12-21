import assert from 'node:assert/strict'
import test from 'node:test'
import {
  findCustomers,
  findCustomersByMobile,
  matchesMobile,
  phoneDigits,
} from '../src/customers.js'

test('quick search matches directory fields and partial ticket records', () => {
  const customer = {
    name: 'North Works',
    contact: 'Sample contact',
    mobile: '98765 43210',
    email: 'north@example.test',
    gst: 'GST-123',
    whatsapp: '1112223334',
  }
  const ticket = { name: 'Older company', email: 'older@example.test' }
  const rows = [ticket, customer]
  for (const term of [' works ', 'CONTACT', '+91 9876543210', 'north@', 'gst-1', '222333']) {
    assert.deepEqual(findCustomers(rows, term), [customer])
  }
  assert.deepEqual(findCustomers(rows, 'OLDER@'), [ticket])
  assert.deepEqual(findCustomers(rows, 'unrelated'), [])
  assert.deepEqual(findCustomers(rows, '  '), rows)
})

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
