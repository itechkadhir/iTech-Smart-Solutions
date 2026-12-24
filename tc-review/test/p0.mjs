import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { localSigning, approve } from './agreements.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[row]] = await admin.query('SELECT DATABASE() AS db, @@port AS port')
  assert.equal(row.db, 'synthetic')
  assert.notEqual(Number(row.port), 3306)
  const migration = readFileSync('../backend/schema.sql', 'utf8')
    .split(';').find(sql => sql.includes('ALTER TABLE ticket_signatures'))
  const signing = await localSigning(serve, hostPool)
  let fault
  const pool = {
    query: hostPool.query.bind(hostPool),
    execute: hostPool.execute.bind(hostPool),
    async getConnection() {
      const connection = await hostPool.getConnection()
      const execute = connection.execute.bind(connection)
      const commit = connection.commit.bind(connection)
      connection.execute = (sql, ...args) => {
        if (fault === 'insert' && sql.includes('INSERT INTO ticket_signatures')) {
          fault = null
          throw Object.assign(new Error('Simulated insert failure'), { code: 'ECONNRESET' })
        }
        return execute(sql, ...args)
      }
      connection.commit = async () => {
        await commit()
        if (fault === 'response') {
          fault = null
          throw Object.assign(new Error('Simulated missing commit acknowledgement'), { code: 'ECONNRESET' })
        }
      }
      return connection
    },
  }
  const { origin } = await serve(url => host.before(pool, { signatures: signing(url) }))
  async function api(path, method = 'GET', body, version, generation) {
    const headers = { 'Content-Type': 'application/json' }
    if (version) headers['X-Record-Version'] = version
    if (generation) headers['X-Ticket-Generation'] = generation
    const response = await fetch(origin + '/api/' + path, {
      method, headers, body: JSON.stringify(body),
    })
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
      version: response.headers.get('X-Record-Version'),
    }
  }

  assert.equal((await api('health')).status, 200)
  assert.equal((await api('ready')).status, 503)
  const router = signing(origin)
  router.ready = async () => true
  const ready = await serve(() => host.before(hostPool, { signatures: router }))
  const offline = await serve(() => host.before({
    async query() { throw new Error('Simulated outage') },
  }, { signatures: router }))
  assert.equal((await fetch(ready.origin + '/api/ready')).status, 200)
  assert.equal((await fetch(offline.origin + '/api/ready')).status, 503)
  console.log('PASS readiness requires signing and a database')

  const customer = {
    name: 'Fixture', contact: 'Original', mobile: '', address: '', email: '', gst: '',
  }
  await api('customers/import', 'POST', { customers: [customer] })
  const readCustomer = async (term = '') => (await api(
    'customers/search', 'POST', { history: true, paged: true, term },
  )).body.rows[0]
  const initial = await readCustomer()
  assert.ok(initial.editVersion)
  assert.equal(initial.editVersion, (await readCustomer('fixture')).editVersion)
  const edit = (change, version) => api('customers/1', 'PUT', { ...customer, ...change }, version)
  assert.equal((await edit({})).status, 428)
  const changes = [{ contact: 'Revised' }, { address: 'New site' }]
  const results = await Promise.all(changes.map(change => edit(change, initial.editVersion)))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const winner = changes[results.findIndex(r => r.status === 200)]
  const latest = await readCustomer()
  assert.notEqual(latest.editVersion, initial.editVersion)
  for (const [key, value] of Object.entries(winner)) assert.equal(latest[key], value)
  assert.equal((await edit({ ...winner, mobile: '123' }, latest.editVersion)).status, 200)
  console.log('PASS concurrent customer edits, search versions and fresh retry')

  const draft = {
    id: 'P0-1', name: 'Lab', issue: 'Original', date: '2026-10-01T01:00:00.000Z',
  }
  const create = (data, agreement) => api('tickets', 'POST', { ...data, agreement })
  const outcome = async agreement => (await api('tickets/outcome', 'POST', { agreement })).body
  const proof = await approve(origin, draft)
  fault = 'insert'
  assert.equal((await create(draft, proof)).status, 503)
  assert.equal((await outcome(proof)).ticketId, null)
  assert.equal((await admin.query('SELECT COUNT(*) n FROM tickets'))[0][0].n, 0)
  const retries = await Promise.all([create(draft, proof), create(draft, proof)])
  assert.deepEqual(retries.map(r => r.status).sort(), [201, 403])
  assert.equal((await create(draft, proof)).status, 403)
  await admin.query(migration)
  assert.equal((await outcome(proof)).ticketId, draft.id)
  const automatic = { ...draft, id: '' }
  const second = await approve(origin, automatic)
  fault = 'response'
  assert.equal((await create(automatic, second)).status, 503)
  assert.match((await outcome(second)).ticketId, /^JOB-/)
  assert.equal((await create(automatic, second)).status, 403)
  assert.equal((await admin.query('SELECT COUNT(*) n FROM tickets'))[0][0].n, 2)
  console.log('PASS rollback, concurrent retry, lost commit response, migration rerun and single use')

  const job = 'tickets/' + draft.id
  const path = job + '/report'
  const report = {
    date: '', serial: draft.id, product: '', serviceType: '', action: 'Visit',
    recommendation: '', charges: '100', includeGST: false, engineer: 'other', otherEngineer: '',
  }
  const generation = (await api(job + '?view=history')).body.generation
  assert.ok(generation)
  const empty = await api(path)
  assert.ok(empty.version)
  assert.equal((await api(path, 'PUT', report)).status, 428)
  const saves = await Promise.all([1, 2].map(() => api(path, 'PUT', report, empty.version)))
  assert.deepEqual(saves.map(r => r.status).sort(), [204, 409])
  const prior = await api(path)
  assert.equal(prior.version, saves.find(r => r.status === 204).version)
  const rated = await api(path, 'PATCH', { report, rating: 5 }, prior.version)
  assert.equal(rated.status, 204)
  assert.equal((await api(path, 'PUT', { ...report, action: 'Old' }, prior.version)).status, 409)
  assert.equal((await api(path)).body.rating, 5)
  const changed = { ...report, rating: 5, action: 'New' }
  const saved = await api(path, 'PUT', changed, rated.version)
  assert.equal(saved.status, 204)
  assert.equal((await api(path, 'PATCH', { report: changed, rating: 3 }, rated.version)).status, 409)
  assert.equal((await api(job, 'DELETE', {}, (await api(job)).body.editVersion)).status, 204)
  const next = { ...draft, name: 'Replacement' }
  assert.equal((await create(next, await approve(origin, next))).status, 201)
  assert.equal((await api(path, 'GET', undefined, null, generation)).status, 409)
  assert.equal((await api(path, 'PUT', report, empty.version)).status, 409)
  assert.equal((await api(path, 'PUT', changed, saved.version)).status, 409)
  assert.equal((await api(path, 'PATCH', { report: changed, rating: 3 }, saved.version)).status, 409)
  assert.equal((await api(path)).body, null)
  console.log('PASS first-save race, feedback preservation, stale rating and job number reuse')

  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 } })
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#tickets')
    await page.locator('.ticket-rows').getByText(draft.id).waitFor()
    const current = (await api(job)).body
    assert.equal((await api(job, 'PUT', {
      ...current, issue: 'Revised', address: 'New address', name: 'Changed',
    }, current.editVersion)).status, 200)
    await chooseTicketAction(page, draft.id, 'Edit')
    const form = page.locator('.new-ticket')
    assert.equal(await form.locator('textarea[name=issue]').inputValue(), 'Revised')
    assert.equal(await form.locator('textarea[name=address]').inputValue(), 'New address')
    assert.equal(await form.locator('input[name=name]').inputValue(), 'Changed')
    await form.getByRole('button', { name: 'Save changes' }).click()
    await form.waitFor({ state: 'detached' })
    const reopened = (await api(job)).body
    assert.equal(reopened.issue, 'Revised')
    assert.equal(reopened.address, 'New address')
    assert.equal(reopened.date, current.date)
    console.log('PASS Chrome editor loads and resaves one fresh ticket snapshot')
    await chooseTicketAction(page, draft.id, 'Edit')
    const issue = form.locator('textarea[name=issue]')
    await issue.fill('Unsaved')
    const dismiss = async (action, discard) => {
      const prompt = page.waitForEvent('dialog')
      const click = action()
      const dialog = await prompt
      assert.equal(dialog.message(), 'Discard unsaved ticket changes?')
      if (discard) await dialog.accept()
      else await dialog.dismiss()
      await click
    }
    await dismiss(() => page.keyboard.press('Escape'), false)
    assert.equal(await issue.inputValue(), 'Unsaved')
    await dismiss(() => form.getByLabel('Close', { exact: true }).click(), false)
    await dismiss(() => page.evaluate(() => { location.hash = 'dashboard' }), false)
    assert.equal(await issue.inputValue(), 'Unsaved')
    await dismiss(() => form.getByText('Cancel', { exact: true }).click(), true)
    await form.waitFor({ state: 'detached' })
    assert.equal((await api(job)).body.issue, 'Revised')
    await chooseTicketAction(page, draft.id, 'Edit')
    await issue.waitFor()
    await page.keyboard.press('Escape')
    await form.waitFor({ state: 'detached' })
    console.log('PASS dirty draft Escape, close, navigation, confirmed discard and clean Escape')

    await page.goto(origin + '/#new-ticket')
    await form.getByLabel('Job number').fill('UNSIGNED')
    await form.getByLabel('Customer name').fill('Unsigned customer')
    await form.getByLabel('Service', { exact: true }).check()
    await form.getByLabel('On-Call Service', { exact: true }).check()
    await form.locator('[name=day]').fill('2030-02-12')
    await form.locator('[name=time]').fill('23:59')
    await form.locator('[name=promisedDay]').fill('2030-02-12')
    await form.locator('[name=promisedTime]').fill('23:58')
    await form.getByRole('button', { name: 'Create ticket' }).click()
    assert.ok(await form.isVisible())
    assert.ok(await form.locator('[name=promisedTime]').evaluate(input => input === document.activeElement))
    await form.locator('[name=promisedDay]').fill('2030-02-13')
    await form.locator('[name=promisedTime]').fill('00:00')
    await form.getByLabel('Acknowledgement email').fill('unfinished')
    await form.getByText('Not approved', { exact: true }).waitFor()
    await form.getByRole('button', { name: 'Create ticket' }).click()
    await form.waitFor({ state: 'detached' })
    await page.reload()
    await chooseTicketAction(page, 'UNSIGNED', 'View Tickets')
    await page.locator('[data-field=approval]').getByText('Not approved', { exact: true }).waitFor()
    assert.equal(await page.locator('.signature-preview').count(), 0)
    const unsigned = (await api('tickets/UNSIGNED?view=history')).body
    assert.equal(Date.parse(unsigned.promisedAt) - Date.parse(unsigned.date), 60000)
    assert.equal(unsigned.status, 'New')
    assert.equal(unsigned.email, '')
    assert.ok(!unsigned.creationSignature && !unsigned.originalSummary)
    assert.equal((await admin.query("SELECT COUNT(*) n FROM ticket_signatures WHERE ticketId='UNSIGNED'"))[0][0].n, 0)
    assert.equal((await create({ id: 'UNSIGNED' })).status, 409)
    for (const requestType of ['Service request', 'Product sales', 'Project', 'AMC']) {
      const result = await create({ requestType, approval: 'Approved', creationSignature: 'untrusted' })
      assert.equal(result.status, 201)
      const details = (await api('tickets/' + result.body.id + '?view=history')).body
      assert.equal(details.requestType, requestType)
      assert.ok(!details.creationSignature && !details.approval)
    }
    const date = '2030-02-12T23:59:00.000Z'
    const earlier = '2030-02-11T23:59:00.000Z'
    const times = { id: 'PROMISE', date, promisedAt: earlier }
    const invalid = await create(times)
    assert.equal(invalid.status, 400)
    assert.match(invalid.body.error, /earlier than the request received date and time/)
    assert.equal((await create({ ...times, promisedAt: date })).status, 201)
    const path = 'tickets/PROMISE'
    const edit = async patch => {
      const current = (await api(path)).body
      return api(path, 'PUT', { id: times.id, date, ...patch }, current.editVersion)
    }
    assert.equal((await edit({ promisedAt: earlier })).status, 400)
    assert.equal((await edit({ date: '2030-02-13T00:00:00.000Z' })).status, 400)
    assert.equal((await api(path)).body.promisedAt, date)
    await admin.execute('UPDATE tickets SET promisedAt = ? WHERE id = ?', ['2030-02-11 23:59:00', times.id])
    assert.equal((await edit({ promisedAt: earlier, issue: 'Legacy edit' })).status, 200)
    assert.equal((await edit({ promisedAt: null })).status, 200)
    assert.ok(!(await api(path)).body.promisedAt)
    console.log('PASS promises across midnight, same minute, partial edits, unchanged legacy and clearing')
    console.log('PASS unsigned creation, refresh, no signature row, duplicate job and all request types')
  } finally {
    await browser.close()
  }
})

