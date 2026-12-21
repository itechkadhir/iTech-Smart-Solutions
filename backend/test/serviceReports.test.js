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
