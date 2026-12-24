import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('report validation and signing load without the frontend source tree', async () => {
  const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url))
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context)
      if (result.url.startsWith('file:')) {
        assert.ok(!fileURLToPath(result.url).startsWith(frontend), specifier)
      }
      return result
    },
  })
  try {
    await import('../../backend/reportRoutes.js')
    await import('../../backend/signing/start.js')
  } finally {
    hooks.deregister()
  }
})

test('the signing snapshot and browser share consent, terms and amounts', async () => {
  const { consent } = await import('../../backend/signing/validation.js')
  const browser = await import('../../frontend/src/signing/consent.js')
  assert.ok(consent.length > 0)
  assert.equal(consent, browser.consent)
  const { snapshotOf } = await import('../../backend/signing/snapshot.js')
  const { reportView } = await import('../../frontend/src/signing/reportView.js')
  const { pricedAmounts } = await import('../../frontend/src/reportPricing.js')
  const details = {
    date: '2026-12-22', serial: 'TEST', product: '', serviceType: '', action: '',
    recommendation: '', charges: '500', includeGST: true, engineer: 'other', otherEngineer: '',
  }
  const ticket = { name: 'Example', advanceAmount: '100', details }
  const { snapshot } = snapshotOf(ticket)
  assert.equal(snapshot.amounts.total, '₹590.00')
  assert.deepEqual(snapshot, reportView(ticket, details, pricedAmounts(details, ticket.advanceAmount)))
  assert.ok(snapshot.terms.length > 0)
  assert.throws(() => snapshotOf({ details: { ...details, charges: '0.001' } }), /Check and save/)
})

test('retired report signing setup has no executable SQL or provisioning', async () => {
  const sql = readFileSync(new URL('../../backend/signing/001.sql', import.meta.url), 'utf8')
  assert.ok(sql.split('\n').every(line => !line.trim() || line.startsWith('--')))
  const { migrateSignatures, grantSigning } = await import('../../backend/signing/migration.js')
  await assert.rejects(migrateSignatures(), /Retired signing setup/)
  await assert.rejects(grantSigning(), /Retired signing setup/)
  await assert.rejects(import('../../backend/signing/setup-local.js'), /Retired signing setup/)
})

