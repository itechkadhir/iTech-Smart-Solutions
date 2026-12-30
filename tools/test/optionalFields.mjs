import { stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('dialog', d => d.accept())
    const button = name => page.getByRole('button', { name, exact: true })
    const open = hash => page.goto(origin + '/?test=' + hash + '#' + hash)
    async function save(control, route) {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/' + route) && r.request().method() === 'POST'),
        control.click(),
      ])
      assert.ok(response.ok(), await response.text())
      console.log('PASS', route)
    }
    await open('quotation')
    await button('New Quotation').click()
    const editor = page.locator('.quotation-editor')
    for (const input of await editor.locator('input[type=date], input[type=number]').all()) await input.fill('')
    await save(button('Save Quotation'), 'quotations')
    const [[{details}]] = await admin.query('SELECT details FROM quotation_records')
    const quote = details
    for (const value of [quote.name, quote.date, quote.valid, quote.items[0].name, quote.items[0].price, quote.items[0].quantity]) assert.equal(value, '')
    await open('customer-register')
    await button('Add Customer').click()
    await save(button('Save customer'), 'customers/import')
    await open('master-data')
    await button('Add Product').click()
    await save(page.locator('dialog.master-dialog button[type=submit]'), 'products')
    await open('new-ticket')
    await save(button('Create ticket'), 'tickets')
    const [[{ id }]] = await admin.query('SELECT id FROM tickets')
    for (const document of ['receipt', 'challan']) {
      const url = origin + '/api/tickets/' + encodeURIComponent(id) + '/' + document
      const before = await fetch(url).then(r => r.json())
      const payload = document === 'receipt'
        ? { engineer: '', whatsapp: '', items: before.receipt.items }
        : { details: { ...before.challan, date: '', time: '', items: [
          { brand: '', description: '', serial: '', quantity: '', accessories: '' },
        ] } }
      const result = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', revision: before.revision, ...payload }),
      })
      assert.ok(result.ok, await result.text())
      const after = await fetch(url).then(r => r.json())
      assert.ok(after[document].number)
      assert.equal(after[document].items[0].description, '')
      if (document === 'challan') assert.equal(after.challan.date, '')
      console.log('PASS', document)
    }
    await page.goto(origin + '/?amc#new-ticket')
    const ticket = page.locator('.new-ticket.ticket-editor')
    await ticket.locator('[name=requestType]').selectOption('Service')
    await ticket.locator('[name=serviceType]').selectOption('AMC')
    await ticket.getByText('AMC Registration', { exact: true }).click()
    await save(page.locator('.amc-registration').getByText('Save AMC'), 'amc-registrations')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
