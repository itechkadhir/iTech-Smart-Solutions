import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { ticketApprovals } from '../../backend/signing/ticketApproval.js'
import { checkAmcPdf } from './amcPages.mjs'
import { stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  async function api(path, body, method = body ? 'POST' : 'GET', expected = 200, version) {
    const res = await fetch(origin + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(version && { 'X-Record-Version': version }) },
      body: JSON.stringify(body),
    })
    const result = await res.json()
    assert.equal(res.status, expected, path + ' ' + (result.error || ''))
    return result
  }

  const expiry = '2027-12-31'
  const earlier = '2027-11-30'
  const base = {
    requestType: 'AMC', name: 'Test Company', mobile: '9111111111', contact: 'Tester',
    issue: 'Power failure', address: 'Test city', email: 'test@example.invalid',
    date: '2027-06-01T08:00:00.000Z', amcNumber: 'AMC-SAMPLE', amcExpiry: expiry,
  }
  const registration = {
    date: '2027-01-01', time: '09:00', start: '2027-01-01', expiry, visits: '2',
    breakdowns: '4', receiver: 'Tester', person: 'Team', category: 'Comprehensive',
    items: [{ description: 'Printer', quantity: '1', rate: '100', model: '', serial: 'T1', hsn: '' }],
  }
  const { customer } = await api('amc-registrations', {
    ...base, id: 'original', amcType: 'New AMC', registration,
  }, 'POST', 201)
  const service = { ...base, customer, id: 'service', amcType: 'Existing AMC' }
  await api('tickets', service, 'POST', 201)
  await api('tickets', { ...service, id: 'mixed', amcNumber: 'amc-SAMPLE' }, 'POST', 201)
  const first = await api('tickets/original/amc')
  await api('amc-registrations', {
    ...base, customer, id: 'renewal', amcType: 'AMC Renewal',
    registration: { ...registration, confirmed: true, revision: first.revision,
      start: '2028-01-01', expiry: '2028-12-31' },
  }, 'POST', 201)
  const update = async (id, expiry) => {
    const { contract, revision } = await api('tickets/' + id + '/amc')
    await api('tickets/' + id + '/amc', {
      action: 'save', revision, confirmed: true, details: { ...contract, expiry },
    }, 'PUT')
  }
  const view = id => api('tickets/' + id + '?view=history')
  const before = await view('service')
  const ink = { name: 'Test', strokes: [[[50, 10], [150, 40]]] }
  const signing = ticketApprovals(hostPool, 1)
  let token
  await signing.invite('service', before.editVersion, 'https://example.invalid',
    async (_, url) => { token = url.split('.').at(-1) })
  assert.equal((await signing.customer('review', token)).summary.amcExpiry, expiry)
  await signing.customer('sign', token, ink)
  const approved = () => api('tickets/search', { batch: 1, includeApproval: true, approvals: ['Approved'] })
  assert.equal((await approved()).total, 1)
  const sign = { ...ink, action: 'sign', sealed: false, revision: null }
  const { signature } = await api('tickets/renewal/engineer-signature', sign, 'PUT', 200, (await view('renewal')).editVersion)
  await update('original', earlier)
  assert.equal((await approved()).total, 0)
  assert.equal((await view('service')).ticketApproval, null)
  await api('tickets/service', service, 'PUT', 409, before.editVersion)
  await api('tickets/service/engineer-signature', sign, 'PUT', 409, before.editVersion)
  await update('original', expiry)
  assert.equal((await approved()).total, 0, 'undo cannot revive a signed approval')
  assert.ok((await admin.query('SELECT acknowledgement FROM ticket_approvals'))[0][0].acknowledgement)
  await update('original', earlier)
  await update('renewal', '2028-10-31')
  const renewed = await view('renewal')
  assert.deepEqual(renewed.engineerSignature, signature)
  assert.equal(renewed.amcExpiry, earlier)
  assert.equal(renewed.amc.expiry, '2028-10-31')
  assert.equal(renewed.engineerSignature.amc.expiry, '2028-12-31')
  for (const id of ['original', 'service', 'mixed']) {
    assert.equal((await api('tickets/' + id)).amcExpiry, earlier)
    assert.equal((await view(id)).amc.expiry, earlier)
    assert.equal((await api('tickets/' + id + '/report?editor=1')).amc.expiry, earlier)
    assert.match((await api('tickets/' + id + '/receipt')).receipt.amcException.reference, /Until 2027-11-30/)
  }
  const references = key => api('amc-references', { customer: key, term: 'sample' })
  assert.equal((await references(customer))[0].amcExpiry, earlier)
  assert.deepEqual(await references(customer.toLowerCase()), [])
  assert.equal((await api('amc-lookup', { customer, number: base.amcNumber })).expiry, earlier)
  const edited = await api('tickets/service', { ...service, issue: 'Edited', amcExpiry: earlier }, 'PUT')
  assert.equal(edited.amcExpiry, earlier)
  const [originals] = await admin.query('SELECT amcExpiry FROM tickets')
  assert.ok(originals.every(row => row.amcExpiry === expiry))
  console.log('PASS current AMC dates, case matching, previous vs renewed expiry, approval revocation, original rows and signatures')

  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#tickets')
    await chooseTicketAction(page, 'renewal', 'View Tickets')
    const panel = page.locator('details[open] .oc-amc')
    await panel.getByText('30 Nov 2027').waitFor()
    await panel.getByText('31 Oct 2028').waitFor()
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      assert.ok(await panel.evaluate(e => e.scrollWidth <= e.clientWidth + 1))
    }
    const download = page.waitForEvent('download', { timeout: 15000 })
    await page.getByRole('button', { name: 'Export PDF', exact: true }).click()
    const original = await checkAmcPdf(readFileSync(await (await download).path()))
    assert.match(original, /31\/12\/2027/)
    assert.match(original, /31\/12\/2028/)
    assert.doesNotMatch(original, /30\/11\/2027|31\/10\/2028/)
    await page.reload()
    await chooseTicketAction(page, 'service', 'Edit')
    const field = page.locator('.new-ticket [name=amcExpiry]')
    assert.equal(await field.inputValue(), earlier)
    assert.ok(await field.evaluate(el => el.readOnly))
    await page.reload()
    await chooseTicketAction(page, 'original', 'View Tickets')
    await panel.getByText('30 Nov 2027').waitFor()
    await page.getByRole('button', { name: 'AMC Contract', exact: true }).click()
    const editor = page.locator('.amc-contract')
    await editor.getByLabel('Expiry date', { exact: true }).fill('2027-10-31')
    await editor.getByText('Save contract', { exact: true }).click()
    await editor.getByText('Saved', { exact: true }).waitFor()
    await editor.getByLabel('Close', { exact: true }).click()
    await panel.getByText('31 Oct 2027').waitFor()
    assert.equal((await references(customer))[0].amcExpiry, '2027-10-31')
    console.log('PASS live AMC ticket view and editor, responsive renewal details and original signed PDF')
  } finally {
    await browser.close()
  }
})
