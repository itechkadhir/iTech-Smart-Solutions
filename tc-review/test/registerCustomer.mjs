import assert from 'node:assert/strict'
import { stage } from './stage.mjs'
import { chromium } from 'playwright-core'

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  const signatures = (req, res, next) => next()
  const strokes = [[[1, 2], [3, 4]]]
  signatures.reserveAgreement = () => ({
    strokes, signedAt: '2026-12-23 10:00:00', consentVersion: '1',
    summaryHash: Buffer.alloc(32), finish: outcome => assert.equal(outcome, 'committed'),
  })
  const app = host.before(hostPool, { signatures })
  const { origin } = await serve(() => app)
  const profile = {
    name: 'Sample', type: 'Company', contact: 'Test', mobile: '9876543210',
    email: 'test@example.test', address: 'Test road', gst: 'TEST123',
  }
  async function post(path, data, status = 201) {
    const res = await fetch(origin + '/api/' + path, {
      method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' },
    })
    const result = await res.json()
    assert.equal(res.status, status, JSON.stringify(result))
    return result
  }
  const ticket = (id, data = profile, status) => post('tickets', { ...data, id }, status)
  const directory = () => post('customers/search', { history: true, paged: true }, 200)
  const history = async serial => (await post('customers/' + serial + '/history', { paged: true }, 200))
    .rows.map(row => row.reference).sort()
  await ticket('EMPTY', {})
  assert.equal((await directory()).total, 0)
  const [first, second] = await Promise.all([ticket('FIRST'), ticket('SECOND')])
  assert.ok(first.customer)
  assert.equal(first.customer, second.customer)
  const { rows, total } = await directory()
  assert.equal(total, 1)
  for (const [field, value] of Object.entries(profile)) assert.equal(rows[0][field], value)
  assert.deepEqual(await history(rows[0].serial), ['FIRST', 'SECOND'])
  const different = await ticket('DIFFERENT', { ...profile, address: 'Other' })
  assert.notEqual(different.customer, first.customer)
  const selected = await ticket('SELECTED', { ...profile, customer: first.customer, contact: 'Changed' })
  assert.equal(selected.customer, first.customer)
  await ticket('FIRST', { ...profile, name: 'Rollback' }, 409)
  assert.equal((await directory()).total, 2)
  assert.deepEqual(await history(rows[0].serial), ['FIRST', 'SECOND', 'SELECTED'])
  const individual = await ticket('PERSON', { name: 'Person', type: 'Individual' })
  const company = await ticket('BUSINESS', { name: 'Person', type: 'Company' })
  assert.notEqual(individual.customer, company.customer)
  const emailed = await app.locals.prepareAgreement({ ...profile, id: 'EMAIL', name: 'Email' }, true)
  assert.ok(emailed.values.customer)
  assert.equal((await directory()).total, 5)
  await ticket('SIGNED', { ...profile, agreement: 'A'.repeat(43) })
  const signed = await (await fetch(origin + '/api/tickets/SIGNED?view=history')).json()
  assert.deepEqual(signed.creationSignature, strokes)
  assert.equal(signed.customer, first.customer)
  await post('customers/import', { customers: [{ ...profile, name: 'Imported', customer: 'CUSTOM-1', whatsapp: '555' }] }, 200)
  assert.equal((await ticket('IMPORT', { ...profile, name: 'Imported' })).customer, 'CUSTOM-1')
  console.log('PASS signed ticket and imported customer')
  console.log('PASS exact match, concurrency, different details, selected customer, rollback, blank, type, history, email preparation')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    await page.goto(origin + '/#tickets')
    await page.getByRole('button', { name: 'New Ticket', exact: true }).first().click()
    const form = page.locator('dialog.new-ticket[open]')
    await form.locator('[name=name]').fill('Browser Sample')
    await form.locator('[name=mobile]').fill('9876501234')
    await form.locator('[name=id]').fill('UI-123')
    await form.locator('button[type=submit]').click()
    await form.waitFor({ state: 'hidden' })
    await page.getByRole('link', { name: 'Customer', exact: true }).click()
    await page.reload()
    await page.locator('.customer-summary').filter({ hasText: 'Browser Sample' }).click()
    await page.getByText('Ticket · UI-123', { exact: true }).first().waitFor()
    console.log('PASS browser manual ticket -> Customer history -> linked job after reload')
  } finally {
    await browser.close()
  }
})
