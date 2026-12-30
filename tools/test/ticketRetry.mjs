import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    page.setDefaultTimeout(10000)
    const statuses = []
    const keys = []
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname !== '/api/tickets' || route.request().method() !== 'POST') return route.continue()
      keys.push(route.request().postDataJSON().submissionId)
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
      statuses.push(response.status())
      if (statuses.length === 1) await route.abort('connectionreset')
      else await route.fulfill({ response })
    })
    await page.goto(origin + '/#new-ticket')
    const form = page.locator('dialog.ticket-editor[open]')
    await form.locator('[name=requestType]').selectOption('Project')
    await form.locator('[name=name]').fill('Demo workshop')
    const issue = form.locator('[name=issue]')
    await issue.fill('Recovery project')
    const create = form.getByRole('button', { name: 'Create ticket', exact: true })
    const dialog = page.waitForEvent('dialog')
    await create.evaluate(button => { button.click(); button.click() })
    const alert = await dialog
    assert.match(alert.message(), /Could not save/)
    await alert.accept()
    const tickets = async () => (await admin.query('SELECT id FROM tickets'))[0]
    assert.deepEqual(statuses, [201])
    const original = await tickets()
    assert.equal(original.length, 1)
    assert.equal(await issue.inputValue(), 'Recovery project')
    console.log('PASS simultaneous clicks sent one request and the draft survived loss of the response')
    await create.click()
    await form.waitFor({ state: 'hidden' })
    const result = await tickets()
    console.log('New Ticket rows before and after retry:', original.length, result.length)
    assert.deepEqual(result, original, 'Retrying the same New Ticket draft created another record')
    assert.deepEqual(statuses, [201, 200])
    assert.ok(keys[0] && keys[0] === keys[1])
    await page.getByRole('button', { name: 'New Ticket', exact: true }).first().click()
    await form.locator('[name=requestType]').selectOption('Project')
    await form.locator('[name=name]').fill('Demo workshop')
    await issue.fill('Recovery project')
    await create.click()
    await form.waitFor({ state: 'hidden' })
    assert.notEqual(keys[2], keys[0])
    assert.deepEqual(statuses, [201, 200, 201])
    assert.equal((await tickets()).length, 2)
    console.log('PASS retry reuses the draft ID, intentional new draft gets a new number')
  } finally {
    await browser.close()
  }
})