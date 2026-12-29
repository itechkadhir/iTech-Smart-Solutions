import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewOf, matchesReview, currentCreation, signatureCustomer, creationHash } from '../signing/approvalReview.js'
import { digest } from '../signing/validation.js'

const ticket = {
  id: 'T1', customer: 'C1', type: 'Company', name: 'Example', contact: 'Sam',
  email: 'sam@example.test', address: 'Local', mobile: '9999999999', gst: 'GST-A',
  createdAt: '2026-04-01 10:00:00.000000', approvalRevision: 0,
  requestType: 'Service request', issue: 'Power', promisedAt: '2026-04-02 14:00:00',
  approximateServiceCharge: '500.00', advanceAmount: '0.00',
}
const item = { product: 'Monitor', brand: 'ABC', model: '01', problem: 'LED', quantity: 1, serials: ['123'] }
const review = reviewOf(ticket, [item])
const signature = { customerHash: signatureCustomer(ticket), contentHash: creationHash(review) }

test('customer, request, charge, schedule and product edits revoke both forms of approval', () => {
  function revoked(row, line) {
    const revised = reviewOf(row, [line])
    assert.equal(currentCreation(signature, row, revised), false)
    assert.equal(matchesReview({ reviewHash: review.hash }, revised), false)
  }
  for (const key of ['id', 'customer', 'name', 'contact', 'email', 'address', 'mobile', 'gst', 'type',
    'requestType', 'issue', 'approximateServiceCharge', 'advanceAmount', 'approvalRevision']) {
    revoked({ ...ticket, [key]: 'changed' }, item)
  }
  revoked({ ...ticket, promisedAt: '2026-04-03 14:00:00' }, item)
  for (const key of ['product', 'brand', 'model', 'quantity', 'problem']) {
    revoked(ticket, { ...item, [key]: 'changed' })
  }
})

test('internal workflow, hidden serials and line IDs leave customer approval intact', () => {
  const row = { ...ticket, feedback: 'Follow up', status: 'Completed', priority: 'High', department: 'IT' }
  const updated = reviewOf(row, [{ ...item, id: 8, serials: [] }])
  assert.equal(currentCreation(signature, row, updated), true)
  assert.equal(matchesReview({ reviewHash: review.hash }, updated), true)
})

test('warranty, AMC, sales and project reviews protect their own details and serials', () => {
  for (const [requestType, fields] of [
    ['Warranty', ['invoiceDate', 'invoiceNumber']], ['AMC', ['amcNumber', 'amcType', 'amcExpiry']],
    ['Product sales', []], ['Project', []],
  ]) {
    const row = { ...ticket, requestType }
    const saved = { reviewHash: reviewOf(row, [item]).hash }
    for (const key of [...fields, 'issue', 'contact', 'promisedAt']) {
      assert.equal(matchesReview(saved, reviewOf({ ...row, [key]: null }, [item])), false, key)
    }
    assert.equal(matchesReview(saved, reviewOf(row, [{ ...item, serials: ['456'] }])), false)
  }
})

test('unverifiable creation signatures are historical, and old email hashes require an unedited matching review', () => {
  const original = { customerHash: signature.customerHash, summaryHash: digest('legacy') }
  assert.equal(currentCreation(original, ticket, review), false)
  const oldEmail = { reviewHash: digest(JSON.stringify([
    'id:C1', ticket.email, ticket.address, ticket.mobile, ticket.createdAt, review.summary, review.consent,
  ])) }
  assert.equal(matchesReview(oldEmail, review), true)
  assert.equal(matchesReview(oldEmail, reviewOf({ ...ticket, approvalRevision: 2 }, [item])), false)
  assert.equal(matchesReview(oldEmail, reviewOf({ ...ticket, email: 'new@example.test' }, [item])), false)
  assert.equal(matchesReview(oldEmail, reviewOf(ticket, [])), false)
})
