import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'

const profile = { customer: 'C1', name: 'Demo', address: 'Chennai', requestType: 'AMC' }
const item = { description: 'Inverter', model: 'A1', serial: 'S1', hsn: '', quantity: '1', rate: '500' }
const terms = {
  start: '2027-01-01', expiry: '2027-12-31', date: '2026-12-20', time: '09:00',
  visits: '4', breakdowns: '6', category: 'Comprehensive', items: [item],
  receiver: 'Client', person: 'Staff',
}

async function checkEditor(origin, number) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 980 } })
    page.setDefaultTimeout(6500)
    await page.goto(origin + '/#amc')
    const row = page.locator('.amc-history article').filter({ hasText: number })
    await row.locator('.customer-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Edit AMC', exact: true }).click()
    const form = page.locator('.amc-edit')
    const field = name => form.getByLabel(name, { exact: true })
    const consent = form.locator('[name=confirmed]')
    const start = field('Start date')
    assert.equal(await start.getAttribute('min'), '2028-01-01')
    await field('Authorized signatory').fill('New staff')
    assert.equal(await consent.count(), 0)
    await start.fill('2027-12-31')
    assert.ok(await start.evaluate(input => input.validity.rangeUnderflow))
    await start.fill('2028-01-15')
    assert.ok(await consent.evaluate(input => input.required && !input.checked))
    for (const change of [
      () => field('Customer signatory').fill('Updated client'),
      () => form.getByText('Add product').click(),
      () => form.getByText('Remove product 2').click(),
      () => field('Rate (₹)').fill('600'),
    ]) {
      await consent.check()
      await change()
      assert.equal(await consent.isChecked(), false)
    }
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 770 })
      assert.ok(await form.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await consent.check()
    const saved = page.waitForResponse(r => r.url().endsWith('/amc') && r.request().method() === 'PUT')
    await form.getByRole('button', { name: 'Save changes' }).click()
    const result = await saved
    assert.equal(result.status(), 200, await result.text())
    assert.equal(result.request().postDataJSON().confirmed, true)
    await consent.waitFor({ state: 'hidden' })
  } finally {
    await browser.close()
  }
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  await admin.query(
    "INSERT INTO customers(customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Demo','Client','','','','Chennai')",
  )
  const request = (path, body, method = body ? 'POST' : 'GET') =>
    fetch(origin + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  const expect = async (pending, status = 200) => {
    const response = await pending
    const data = await response.json()
    assert.equal(response.status, status, data.error || response.url)
    return data
  }
  const register = payload => request('amc-registrations', { ...profile, ...payload })
  const path = id => 'tickets/' + encodeURIComponent(id) + '/amc'
  const read = id => expect(request(path(id)))
  const put = (state, change) => request(path(state.contract.ticketId), {
    revision: state.revision, ...change,
  }, 'PUT')
  const edit = (state, changes, confirmed) => put(state, {
    action: 'save', details: { ...state.contract, ...changes }, confirmed,
  })
  const sign = (state, role) => put(state, {
    action: 'sign', role, consent: true, strokes: [[[5, 5], [40, 40], [100, 12]]],
  })
  const renew = (source, start, expiry = '2028-12-31', confirmed = true) => register({
    amcType: 'AMC Renewal', amcNumber: source.contract.number,
    registration: { ...terms, revision: source.revision, start, expiry, confirmed },
  })
  const registration = { submissionId: crypto.randomUUID(), amcType: 'New AMC', registration: terms }
  const root = await expect(register(registration), 201)
  assert.deepEqual(await expect(register(registration)), { id: root.id })
  await expect(register({ ...registration, registration: { ...terms, visits: '5' } }), 409)
  console.log('PASS new AMC retry preserves the original ticket and rejects changed terms')
  const parent = await read(root.id)
  for (const start of ['2027-12-15', '2027-12-31', '2027-12-31 ']) await expect(renew(parent, start), 400)
  await expect(renew(parent, '2028-01-01', '2028-12-31', false), 400)
  const attempts = await Promise.all([renew(parent, '2028-01-01'), renew(parent, '2028-01-01')])
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409])
  const child = await expect(attempts.find(r => r.ok), 201)
  await expect(renew(parent, '2028-01-10'), 409)
  for (const table of ['tickets', 'amc_contracts']) {
    assert.equal((await admin.query('SELECT COUNT(*) n FROM ' + table))[0][0].n, 2)
  }
  const renewal = await read(child.id)
  assert.equal(renewal.previousExpiry, parent.contract.expiry)
  assert.ok(renewal.contract.confirmedAt)
  await expect(edit(renewal, { start: '2027-12-31' }, true), 400)
  await expect(edit(parent, { expiry: '2028-01-01' }), 409)
  assert.deepEqual(await read(root.id), parent)
  console.log('PASS inclusive boundaries, next-day start, concurrent duplicate prevention and rollback')

  // A stale client that round-trips the entire old contract also sends the old confirmedAt.
  for (const changes of [
    { start: '2028-01-02' }, { expiry: '2028-12-30' }, { visits: '5' }, { breakdowns: '3' },
    { category: 'Non-Comprehensive' }, { receiver: 'Other' }, { address: 'Madurai' }, { gst: '123' },
    { items: [item, item] }, { items: [{ ...item, description: 'Printer' }] },
    { items: [{ ...item, quantity: '2' }] }, { items: [{ ...item, rate: '600' }] },
  ]) {
    const refused = await expect(edit(renewal, changes), 400)
    assert.match(refused.error, /confirm/i)
  }
  assert.deepEqual(await read(child.id), renewal)
  const adminEdit = await expect(edit(renewal, { person: 'Office', date: '2026-12-21', time: '11:30' }))
  assert.equal(adminEdit.contract.confirmedAt, renewal.contract.confirmedAt)
  await expect(edit(renewal, { visits: '5' }, true), 409)
  await checkEditor(origin, renewal.contract.number)
  const changed = await read(child.id)
  assert.equal(changed.contract.start, '2028-01-15')
  assert.equal(changed.contract.items[0].rate, '600')
  assert.equal(changed.contract.receiver, 'Updated client')
  assert.ok(changed.contract.confirmedAt > renewal.contract.confirmedAt)
  console.log('PASS renewal reconfirmation, administrative edits, stale versions and responsive editor')

  const next = await expect(renew(changed, '2029-01-15', '2029-12-31'), 201)
  await expect(edit(changed, { expiry: '2029-01-15' }, true), 409)
  assert.equal((await read(next.id)).contract.previous, changed.contract.number)
  await expect(renew(parent, '2029-12-31', '2030-01-31'), 409)
  const sibling = await expect(renew(parent, '2030-01-01', '2030-12-31'), 201)
  await expect(edit(await read(sibling.id), { start: '2029-12-31' }, true), 409)
  await expect(edit(await read(next.id), { expiry: '2030-01-01' }, true), 409)
  // A separate contract owned by the same customer may cover this period independently.
  const other = await expect(register({ amcType: 'New AMC', registration: terms }), 201)
  const independent = await read(other.id)
  const first = await expect(renew(independent, '2028-01-01'), 201)
  assert.deepEqual(await read(other.id), independent)
  const earlier = await read(first.id)
  const second = await expect(renew(earlier, '2029-01-15', '2029-12-31'), 201)
  const later = await read(second.id)
  // Both edits succeed independently. Together they would claim the same day.
  const competing = await Promise.all([
    edit(earlier, { expiry: '2029-01-10' }, true),
    edit(later, { start: '2029-01-10' }, true),
  ])
  assert.equal(competing.filter(r => r.status === 200).length, 1)
  assert.ok(competing.some(r => [400, 409].includes(r.status)))
  assert.ok((await read(first.id)).contract.expiry < (await read(second.id)).contract.start)

  // A material change outside the normal save flow cannot reuse an earlier confirmation.
  await admin.execute(
    "UPDATE amc_contracts SET details=JSON_SET(details,'$.visits','7') WHERE ticketId=?", [sibling.id],
  )
  const stale = await read(sibling.id)
  assert.ok(!stale.contract.confirmedAt)
  await expect(sign(stale, 'customer'), 409)
  await expect(edit(stale, {}), 400)
  const reconfirmed = await expect(edit(stale, {}, true))
  assert.ok(reconfirmed.contract.confirmedAt)
  assert.equal(reconfirmed.contract.visits, '7')
  console.log('PASS simultaneous edits on different tickets and detection of stale confirmation')

  // Simulate an old inconsistent parent. Signing must re-read it, even when the renewal revision matches.
  const setParentExpiry = expiry => admin.execute(
    "UPDATE amc_contracts SET details=JSON_SET(details,'$.expiry',?) WHERE ticketId=?", [expiry, root.id],
  )
  await setParentExpiry('2028-01-15')
  assert.ok([400, 409].includes((await sign(changed, 'customer')).status))
  await setParentExpiry(parent.contract.expiry)
  assert.deepEqual(await read(child.id), changed)
  const signedOnce = await expect(sign(changed, 'customer'))
  await expect(edit(signedOnce, { visits: '5' }, true), 409)
  const frozen = await expect(sign(signedOnce, 'authorized'))
  const pdf = async () => {
    const response = await request(path(child.id) + '/pdf?revision=' + frozen.revision)
    assert.equal(response.status, 200)
    return Buffer.from(await response.arrayBuffer())
  }
  const bytes = await pdf()
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  await expect(put(frozen, { action: 'clear', role: 'customer' }), 409)
  await expect(edit(frozen, { address: 'Changed' }, true), 409)
  assert.deepEqual((await read(child.id)).contract, frozen.contract)
  assert.deepEqual(await pdf(), bytes)
  console.log('PASS coverage gaps, chained renewals, signing revalidation and unchanged final PDF')
})
