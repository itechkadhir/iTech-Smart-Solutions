import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

const onCall = 'Service request'
const types = ['Product sales', 'Project', 'Warranty', 'AMC']
const charges = { approximateServiceCharge: '1500.00', advanceAmount: '500.00' }

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool))
  const path = id => origin + '/api/tickets/' + encodeURIComponent(id)
  async function save(id, method, data, expected = method === 'POST' ? 201 : 200) {
    const response = await fetch(method === 'POST' ? origin + '/api/tickets' : path(id), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...data }),
    })
    assert.equal(response.status, expected, await response.text())
  }
  async function verify(id, type, expected = {}) {
    const row = await (await fetch(path(id))).json()
    assert.equal(row.requestType, type)
    for (const key of Object.keys(charges)) assert.equal(row[key], expected[key] ?? null)
  }

  for (const [index, requestType] of types.entries()) {
    const id = 'test-' + index
    await save(id, 'POST', { requestType, ...charges })
    await verify(id, requestType)
    await save(id, 'PUT', { requestType, ...charges, advanceAmount: 'invalid-hidden-charge' })
    await verify(id, requestType)
    // Simulate a pre-upgrade ticket. Editing the issue must preserve both original amounts.
    await admin.execute('UPDATE tickets SET approximateServiceCharge=1500,advanceAmount=500 WHERE id=?', [id])
    await save(id, 'PUT', { requestType, issue: 'Updated', advanceAmount: '', approximateServiceCharge: '75' })
    await save(id, 'PUT', { issue: 'Older client', advanceAmount: '99' })
    await verify(id, requestType, charges)
    await save(id, 'PUT', { requestType: onCall, ...charges, advanceAmount: '-1' }, 400)
    await verify(id, requestType, charges)
    await save(id, 'PUT', { requestType: onCall })
    await verify(id, onCall)
    await save(id, 'PUT', { requestType: onCall, ...charges })
    await verify(id, onCall, charges)
    await save(id, 'PUT', { requestType, ...charges })
    await verify(id, requestType)
  }
  console.log('PASS direct ticket writes, historical amounts, old clients, type changes and amount validation')

  const id = 'edit-charges'
  await save(id, 'POST', { requestType: onCall, ...charges })
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const form = page.locator('dialog.ticket-editor[open]')
    const field = key => form.locator('[name="' + key + '"]')
    async function choose(type) {
      if (type === 'Product sales' || type === 'Project') {
        await field('requestType').selectOption(type === 'Project' ? type : 'Sales')
      } else {
        if (await field('requestType').inputValue() !== 'Service') {
          await field('requestType').selectOption('Service')
        }
        await field('serviceType').selectOption(type)
      }
    }
    async function submit(type, editing = false) {
      await choose(type)
      for (const key of Object.keys(charges)) assert.ok(await field(key).isDisabled())
      const response = page.waitForResponse(r => r.request().method() === (editing ? 'PUT' : 'POST') &&
        r.url() === (editing ? path(id) : origin + '/api/tickets'))
      await form.getByRole('button', { name: editing ? 'Save changes' : 'Create ticket', exact: true }).click()
      const result = await response
      assert.equal(result.status(), editing ? 200 : 201)
      const body = result.request().postDataJSON()
      for (const key of Object.keys(charges)) assert.ok(!Object.hasOwn(body, key))
      await verify((await result.json()).id, type)
      await form.waitFor({ state: 'hidden' })
    }
    await page.goto(origin + '/#tickets')
    await chooseTicketAction(page, id, 'Edit')
    for (const [key, value] of Object.entries(charges)) assert.equal(await field(key).inputValue(), value)
    await choose('Project')
    await choose(onCall)
    assert.equal(await field('advanceAmount').inputValue(), charges.advanceAmount)
    await submit('Product sales', true)
    for (const type of types) {
      await page.goto(origin + '/#new-ticket')
      await choose(onCall)
      await field('approximateServiceCharge').fill('1500')
      // Hidden invalid fields cannot block submission of an unrelated request.
      await field('advanceAmount').fill('-1')
      await submit(type)
    }
    console.log('PASS new and edited ticket payloads omit hidden amounts and restore the unsaved On-Call draft')
  } finally {
    await browser.close()
  }
})
