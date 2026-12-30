import assert from 'node:assert/strict'
import test from 'node:test'
import { validateReport } from '../serviceReports.js'

const report = {
  date: '',
  serial: '',
  product: '',
  serviceType: '',
  action: '',
  recommendation: '',
  charges: '',
  includeGST: false,
  engineer: 'R. Kadhirvelan',
  otherEngineer: '',
}

test('report time, WhatsApp number and call status are optional and validated', () => {
  assert.equal(validateReport({...report, time:'11:30', whatsapp:'9876543210', callStatus:'Completed'}),null)
  for (const change of [{time:'24:30'},{callStatus:'Unknown'},{whatsapp:123}]) {
    assert.ok(validateReport({...report,...change}))
  }
})

test('staff notes for cancelled and escalated calls are bounded and optional', () => {
  for (const key of ['cancellationReason', 'escalationReason', 'nextSteps']) {
    assert.equal(validateReport({ ...report, [key]: 'Sample note' }), null)
    for (const value of [true, null, 'x'.repeat(4001)]) assert.ok(validateReport({ ...report, [key]: value }))
  }
})

test('optional fields may be blank or filled', () => {
  assert.equal(validateReport(report), null)
  assert.equal(validateReport({
    ...report,
    date: '2028-02-29',
    charges: '1200.25',
    includeGST: true,
    engineer: 'other',
    otherEngineer: 'Sample Engineer',
  }), null)
})

test('a replacement cannot omit fields or include ticket updates', () => {
  assert.ok(validateReport({ action: 'Incomplete update' }))
  assert.ok(validateReport({ ...report, status: 'Completed' }))
})

test('invalid field values cannot replace a saved report', () => {
  for (const fields of [
    { charges: '100.999' },
    { charges: '-12' },
    { includeGST: 'true' },
    { date: '2026-02-29' },
    { engineer: 'unknown' },
    { recommendation: 'x'.repeat(12001) },
  ]) {
    assert.ok(validateReport({ ...report, ...fields }))
  }
})

test('report pricing rejects conflicting taxes, altered service charges and invalid products', () => {
  const service = { price: '118', inclusive: true, sgst: 9, cgst: 9, tax118: false }
  const product = { ...service, id: 1, name: 'Laptop', quantity: 2 }
  const valid = { ...report, charges: '100.00', pricing: { service, products: [product] } }
  assert.equal(validateReport(valid), null)
  assert.ok(validateReport({ ...valid, charges: '500' }))
  assert.ok(validateReport({ ...valid, includeGST: true }))
  for (const invalid of [
    { sgst: 18 }, { cgst: 18 }, { sgst: 11 }, { tax118: true },
    { quantity: 0 }, { quantity: 1.5 }, { price: '0.001' }, { price: '-1' },
    { price: '1e4' }, { price: '99999999999', quantity: 4000000 }, { price: 12 },
  ]) {
    assert.ok(validateReport({ ...valid, pricing: { service, products: [{ ...product, ...invalid }] } }))
  }
})

test('report-only products require valid names, quantities, distinct keys and taxes', () => {
  const service = { price: '', inclusive: false, sgst: 0, cgst: 0, tax118: false }
  const extra = { ...service, id: 1, name: 'Spare cable', quantity: 2, price: '10' }
  const validate = extraProducts => validateReport({
    ...report, pricing: { service, products: [], extraProducts },
  })
  assert.equal(validate([extra]), null)
  assert.equal(validate([{ ...extra, name: '', quantity: '', price: '' }]), null)
  assert.equal(validate([]), null)
  assert.ok(validate(null))
  assert.ok(validate([extra, extra]))
  for (const fields of [
    { name: 'x'.repeat(256) }, { quantity: 0 }, { quantity: 1.2 },
    { sgst: 18, cgst: 9 }, { price: '-4' }, { tax118: true }, { productId: 2 },
  ]) {
    assert.ok(validate([{ ...extra, ...fields }]))
  }
})

test('service report ratings are optional whole stars only', () => {
  for (const rating of [1, 2, 3, 4, 5]) {
    assert.equal(validateReport({ ...report, rating }), null)
  }
  for (const rating of [0, 6, 4.5, '3', null, false]) {
    assert.ok(validateReport({ ...report, rating }))
  }
  assert.ok(validateReport({ ...report, rating: 4, strokes: [] }))
})
