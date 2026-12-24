import { chooseTicketAction } from './ticketMenu.mjs'
import { approveForm } from './agreements.mjs'
import assert from 'node:assert/strict'
import { checkOrders } from './recordControls.mjs'
import { findCustomers } from '../../frontend/src/customers.js'
import {
  completionSummary,
  countTickets,
  fiscalYears,
  ticketGroups,
} from '../../frontend/src/tickets.js'

const post = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const bytes = (rows) => Buffer.byteLength(JSON.stringify(rows))
const serials = (rows) => rows.map((row) => row.serial)
const asDates = (rows) => rows.map((row) => ({ ...row, date: new Date(row.date) }))

export async function checkReads({ api, customers, list, summary, admin, origin }) {
  const read = (path, data) => api(path, post(data))
  await checkOrders({ read, admin, origin, post })
  const first = await read('tickets/search', {})
  assert.equal(first.total, list.length)
  assert.deepEqual(first.rows, list.slice(0, 60))
  const keys = await read('tickets/search', { expanded: true })
  assert.deepEqual(
    keys,
    list.map((row) => row.id),
  )
  for (let i = 0; i < keys.length; i += 60) {
    const page = await read('tickets/page', { ids: keys.slice(i, i + 60) })
    assert.deepEqual(page, list.slice(i, i + 60))
  }
  assert.equal(
    (await fetch(origin + '/api/tickets/page', post({ ids: keys.slice(0, 61) }))).status,
    400,
  )
  const history = await read('tickets/history', { key: 'id:synthetic-0' })
  assert.deepEqual(
    history.map((t) => t.id),
    list.filter((t) => t.customer === 'synthetic-0').map((t) => t.id),
  )
  const query = {
    department: 'IT',
    status: 'New',
    requestType: 'Project',
    name: 'sample 0',
    mobile: '915550000000',
  }
  assert.equal((await read('tickets/search', query)).total, 150)
  assert.equal(
    (await read('tickets/search', { ...query, groupStatus: 'Pending' })).total,
    0,
  )
  const last = await read('customers/search', { term: '5550000000' })
  assert.equal(last.total, 1)
  assert.equal(last.rows[0].serial, 1)
  for (const term of [
    'Sample 41',
    'தமிழ்',
    '+91 55500 00000',
    'sample 4890',
    '0_0%',
    "x' OR 1=1",
  ]) {
    const expected = findCustomers(customers, term)
    let before
    const rows = []
    do {
      const result = await read('customers/search', { term, before, history: true })
      if (!before) assert.equal(result.total, expected.length)
      assert.ok(result.rows.length <= 64)
      rows.push(...result.rows)
      before = result.next
    } while (before)
    assert.deepEqual(serials(rows), serials(expected))
  }
  const dashboard = await api('tickets?view=dashboard&zone=Asia%2FKolkata')
  assert.equal(countTickets(dashboard), summary.length)
  console.log('JSON bytes before/after', {
    tickets: [bytes(list), bytes(first)],
    expandedKeys: bytes(keys),
    dashboard: [bytes(summary), bytes(dashboard)],
    customers: [bytes(customers), bytes(last)],
  })

  const [[db]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(db.name, 'synthetic')
  await admin.query("UPDATE customers SET hiddenFromHistory=1, gst='G-42' WHERE serial=1")
  assert.equal((await read('customers/search', { term: 'G-42', history: true })).total, 0)
  assert.equal((await read('customers/search', { term: 'G-42' })).total, 1)
  assert.equal((await read('tickets/search', { term: 'G-42' })).total, 150)
  await admin.query("UPDATE customers SET hiddenFromHistory=0, gst='' WHERE serial=1")
  const dates = [
    '2026-03-31 18:29',
    '2026-03-08 04:59',
    '2026-03-08 05:00',
    '2026-11-01 05:30',
    '2026-11-01 06:30',
    '2026-04-01 00:01',
  ]
  for (const [i, date] of dates.entries()) {
    await admin.execute('UPDATE tickets SET date=?, status=? WHERE id=?', [
      date,
      i % 2 ? 'Completed' : 'Pending',
      'ticket-' + i,
    ])
  }
  const originalZone = process.env.TZ
  try {
    for (const zone of ['Asia/Kolkata', 'America/New_York', 'UTC']) {
      process.env.TZ = zone
      const actual = asDates(
        await api('tickets?view=dashboard&zone=' + encodeURIComponent(zone)),
      )
      const expected = asDates(await api('tickets?view=summary'))
      assert.deepEqual(fiscalYears(actual), fiscalYears(expected))
      for (const day of [
        '2026-03-07',
        '2026-03-08',
        '2026-03-31',
        '2026-04-01',
        '2026-11-01',
        '',
      ]) {
        assert.deepEqual(
          completionSummary(actual, day, day),
          completionSummary(expected, day, day),
        )
      }
      for (const [label, group] of Object.entries(ticketGroups(expected))) {
        assert.equal(countTickets(ticketGroups(actual)[label]), group.length)
      }
    }
  } finally {
    if (originalZone) process.env.TZ = originalZone
    else delete process.env.TZ
  }
  await admin.query(
    "UPDATE tickets SET date='2026-03-31 18:30:00',status='New' WHERE status <> 'New'",
  )
  console.log(
    'PASS all pages, filters, linked GST, hidden customers, local FY and DST totals',
  )
}

export async function checkInteractions(page) {
  const history = page.locator('dialog.ticket-history')
  const cdp = await page.context().newCDPSession(page)
  async function memory() {
    await cdp.send('HeapProfiler.collectGarbage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    return { nodes, jsEventListeners, usedSize }
  }
  const samples = []
  for (let i = 0; i < 51; i++) {
    await chooseTicketAction(page, 'ticket-1499', 'View Tickets')
    await history.locator('.report-button').first().waitFor()
    assert.equal(await history.locator('details').count(), 10)
    assert.equal(await history.locator('#history-title span').innerText(), '150')
    await history.getByLabel('Close history').click()
    await history.waitFor({ state: 'detached' })
    if (i % 25 === 0) samples.push(await memory())
  }
  await cdp.detach()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  console.log('History after warm-up, 25 and 50 open/close cycles', samples)
  await checkWrites(page)
}

async function checkWrites(page) {
  const form = page.locator('dialog.new-ticket')
  await page.locator('.ticket-search-bar .secondary').click()
  await form.getByLabel('Job number').waitFor()
  assert.equal(await form.getByLabel('Find a saved customer').count(), 0)
  const customerType = form.getByLabel('Customer type')
  const gst = form.getByLabel('GST number')
  assert.equal(await customerType.inputValue(), 'Company')
  await gst.fill('TEST-GST')
  await customerType.selectOption('Individual')
  assert.equal(await gst.count(), 0)
  await customerType.selectOption('Company')
  assert.equal(await gst.inputValue(), 'TEST-GST')
  await form.getByLabel('Customer name').fill('Sample 4900')
  await form.getByLabel('Mobile number').fill('5550004900')
  const job = form.getByLabel('Job number')
  await job.fill('ticket-0')
  const create = form.getByRole('button', { name: 'Create ticket' })
  await form.getByLabel('Email ID').fill('customer@example.test')
  await form.getByLabel('Service', { exact: true }).check()
  await form.getByLabel('On-Call Service', { exact: true }).check()
  await approveForm(page, form, true)
  await approveForm(page, form)
  await create.click()
  await page.waitForFunction(
    () => document.querySelector('.new-ticket input[name=id]')?.validity.customError,
  )
  await job.fill('fixture-p4')
  const promisedDay = form.getByLabel('Requested date', { exact: true })
  const promisedTime = form.getByLabel('Requested time', { exact: true })
  assert.equal(await promisedDay.inputValue(), '')
  assert.equal(await promisedTime.inputValue(), '')
  await promisedDay.fill('2030-02-12')
  await promisedTime.fill('15:45')
  const department = form.getByRole('button', { name: /^Department:/ })
  const popup = page.getByRole('dialog', { name: 'Select department' })
  assert.equal(await department.innerText(), 'Select department')
  await department.click()
  assert.deepEqual(await popup.locator('button[aria-pressed]').allTextContents(), [
    'IT', 'SECURITY', 'ELECTRICAL', 'RETAIL', 'AUDIO VIDEO AV', 'INTERCOM', 'SOFTWARE',
  ])
  await popup.getByRole('button', { name: 'AUDIO VIDEO AV' }).click()
  await popup.waitFor({ state: 'detached' })
  await department.click()
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'detached' })
  assert.equal(await department.innerText(), 'AUDIO VIDEO AV')
  await form.getByLabel('Project', { exact: true }).check()
  assert.equal(await form.locator('.ticket-agreement').count(), 0)
  await form.getByLabel('Service', { exact: true }).check()
  await form.getByLabel('On-Call Service', { exact: true }).check()
  await approveForm(page, form)
  await form.getByLabel('Approximate service charge (₹)').fill('850.25')
  assert.ok(await create.isEnabled())
  await form.getByText('Not approved', { exact: true }).waitFor()
  await form.getByLabel('Advance amount (₹)').fill('100')
  await form.getByLabel('Problem or service needed').fill('Fixture problem')
  assert.ok(await create.isEnabled())
  await form.getByText('Not approved', { exact: true }).waitFor()
  await form.getByLabel('Email ID').fill('another@example.test')
  await approveForm(page, form)
  await create.click()
  await form.waitFor({ state: 'detached' })
  const quick = page.getByRole('searchbox', { name: 'Search tickets' })
  await quick.fill('5550004900')
  await chooseTicketAction(page, 'fixture-p4', 'Edit')
  assert.equal(await form.getByLabel('Acknowledgement email').count(), 0)
  assert.equal(await form.getByLabel('Email ID').inputValue(), 'another@example.test')
  assert.equal(await promisedDay.inputValue(), '2030-02-12')
  assert.equal(await promisedTime.inputValue(), '15:45')
  assert.equal(await form.getByLabel('Company name').inputValue(), 'Sample 4900')
  assert.equal(await customerType.inputValue(), 'Company')
  assert.equal(await gst.inputValue(), 'TEST-GST')
  assert.equal(await form.locator('input[name="department"]').inputValue(), 'AUDIO VIDEO AV')
  const issue = form.getByLabel('Problem or service needed')
  assert.equal(await issue.inputValue(), 'Fixture problem')
  await issue.fill('Updated fixture')
  await form.getByRole('button', { name: 'Save changes' }).click()
  await form.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.results').getByText('Updated fixture').count(), 0)
  await chooseTicketAction(page, 'fixture-p4', 'View Tickets')
  const history = page.locator('dialog.ticket-history')
  await history.getByText('Updated fixture', { exact: true }).waitFor()
  const preview = history.getByRole('img', { name: 'Ticket creation signature' })
  await preview.waitFor()
  for (const status of ['Completed', 'Pending', 'Completed']) {
    const saved = page.waitForResponse(response =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/tickets/fixture-p4'),
    )
    await history.getByRole('button', { name: status, exact: true }).click()
    const response = await saved
    assert.ok(response.ok())
    assert.deepEqual(response.request().postDataJSON(), { status })
    await history.locator('.history-status[data-status="' + status + '"]').first().waitFor()
    assert.equal(await history.locator('textarea[name="feedback"]').count(), 0)
    assert.ok(await preview.isVisible())
  }
  await history.getByText('Service Report').click()
  const report = page.locator('dialog.service-report')
  const choices = page.locator('dialog.option-popup')
  const options = choices.locator('button[aria-pressed]')
  async function choose(label) {
    await choices.getByRole('button', { name: label, exact: true }).click()
    await choices.waitFor({ state: 'detached' })
  }
  await report.getByText('Advance amount ₹100.00', { exact: true }).waitFor()
  assert.equal(await report.getByLabel('Charges (₹)', { exact: true }).inputValue(), '850.25')
  await report.getByLabel('Charges (₹)', { exact: true }).fill('1000')
  await report.getByText('Balance amount ₹900.00', { exact: true }).waitFor()
  await report.getByRole('group', { name: 'Service charge' })
    .getByRole('checkbox', { name: 'GST (18%)', exact: true }).check()
  await report.getByText('SGST (9%) ₹90.00', { exact: true }).waitFor()
  await report.getByText('CGST (9%) ₹90.00', { exact: true }).waitFor()
  await report.getByText('Total amount ₹1,180.00', { exact: true }).waitFor()
  await report.getByText('Balance amount ₹1,080.00', { exact: true }).waitFor()
  console.log('PASS New Ticket advance and live post-GST service report balance')
  const serviceType = report.getByRole('button', { name: /^Type of service call:/ })
  assert.equal(await serviceType.innerText(), 'On-Call Service')
  await serviceType.click()
  assert.deepEqual(await options.allTextContents(), [
    'On-Call Service', 'Annual Maintenance Contract', 'Warranty',
  ])
  await page.keyboard.press('Escape')
  await choices.waitFor({ state: 'detached' })
  assert.equal(await serviceType.innerText(), 'On-Call Service')
  await serviceType.click()
  await choose('Warranty')
  await report.getByLabel('Serial number').fill('P4')
  const prompt = page.waitForEvent('dialog')
  const escape = page.keyboard.press('Escape')
  const confirmation = await prompt
  await confirmation.dismiss()
  await escape
  assert.equal(confirmation.message(), 'Discard unsaved service report changes?')
  assert.equal(await report.getByLabel('Serial number').inputValue(), 'P4')
  await report.getByText('Save Report', { exact: true }).click()
  await report.getByText('Report saved', { exact: true }).waitFor()
  await report.getByLabel('Close', { exact: true }).click()
  await history.getByText('Service Report').click()
  assert.equal(await report.getByLabel('Charges (₹)', { exact: true }).inputValue(), '1000')
  await report.getByText('Balance amount ₹1,080.00', { exact: true }).waitFor()
  await report.getByLabel('Close', { exact: true }).click()
  await history.getByLabel('Close history').click()
  const advanced = page.getByRole('button', { name: 'Advanced search' })
  if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click()
  const search = page.locator('.search-panel')
  const departmentFilter = search.getByRole('button', { name: /^Department:/ })
  const requestFilter = search.getByRole('button', { name: /^Request type:/ })
  await departmentFilter.click()
  assert.deepEqual(await options.allTextContents(), [
    'All departments', 'IT', 'SECURITY', 'ELECTRICAL', 'RETAIL', 'AUDIO VIDEO AV', 'INTERCOM', 'SOFTWARE',
  ])
  await choose('AUDIO VIDEO AV')
  await requestFilter.click()
  await choose('Annual Maintenance Contract')
  await page.getByText('No matching tickets', { exact: true }).waitFor()
  await requestFilter.click()
  await choose('Service · Warranty')
  await page.getByLabel('Actions for ticket fixture-p4').waitFor()
  await requestFilter.click()
  await choose('All request types')
  await departmentFilter.click()
  await choose('All departments')
  await chooseTicketAction(page, 'fixture-p4', 'Delete')
  await page.locator('dialog.delete-ticket .confirm-delete').click()
  await page.getByText('No matching tickets', { exact: true }).waitFor()
  await quick.fill('')
  await page.getByText('1500 tickets', { exact: true }).waitFor()
  console.log(
    'PASS manual customer entry, duplicate rejection, create, edit, direct status changes without feedback, report save and delete',
  )
}
