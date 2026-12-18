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
