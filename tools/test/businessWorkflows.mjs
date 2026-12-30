import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

const name = 'Sample Workshop'
const email = 'workshop@example.invalid'
const types = ['On-Call Service', 'Warranty', 'AMC', 'Sales', 'Project']
const isService = type => !['Sales', 'Project'].includes(type)
const button = (root, name) => root.getByRole('button', { name, exact: true })
const field = (root, name) => root.getByLabel(name, { exact: true })
const named = (root, name) => root.locator('[name="' + name + '"]')
const region = (view, name) => view.getByRole('region', { name, exact: true })

async function customer(page, origin) {
  await page.goto(origin + '/#customer-register')
  await button(page, 'Add Customer').click()
  const form = page.locator('form.customer-form')
  for (const [key, value] of Object.entries({
    name, email, contact: 'Sample Buyer', address: 'Test street', mobile: '9000000000',
  })) await named(form, key).fill(value)
  await button(form, 'Save customer').click()
  await button(page, 'Actions for ' + name).click()
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await named(form, 'mobile').fill('9000000001')
  await button(form, 'Save changes').click()
  await page.locator('.customer-summary [title="9000000001"]').waitFor()
}

async function registerContract(page) {
  const form = page.locator('.amc-registration')
  const year = new Date().getFullYear()
  await form.getByLabel('Search customers').fill(name)
  await form.getByLabel('Select customer ' + name).click()
  for (const [key, value] of Object.entries({
    'Start date': year + '-01-01', 'Expiry date': (year + 1) + '-12-31',
    'Preventive maintenance visits': '4', 'Breakdown calls': '6',
    Description: 'Workshop printer', 'Model number': 'M12', 'Serial number': 'AMC12',
    'HSN code': '85044010', 'Rate (₹)': '2500', 'Authorized signatory': 'Test Engineer',
  })) await field(form, key).fill(value)
  await button(form, 'Save AMC').click()
  await page.locator('.amc-contract').getByText('Export PDF').waitFor()
}

async function createTicket(page, origin, type) {
  await page.goto(origin + '/#new-ticket')
  const form = page.locator('dialog.ticket-editor[open]')
  await named(form, 'requestType').selectOption(isService(type) ? 'Service' : type)
  if (isService(type)) await named(form, 'serviceType').selectOption(type === 'On-Call Service' ? 'Service request' : type)
  if (type === 'AMC') {
    await form.getByText('AMC Registration', { exact: true }).click()
    await registerContract(page)
    return
  }
  await form.getByLabel('Search customers').fill(name)
  await form.getByLabel('Select customer ' + name).click()
  assert.equal(await named(form, 'mobile').inputValue(), '9000000001')
  await named(form, 'issue').fill(type + ' request for workshop printer')
  if (type === 'Warranty') {
    await named(form, 'invoiceDate').fill(new Date().toISOString().slice(0, 10))
    await named(form, 'invoiceNumber').fill('INV-12')
    await field(form, 'Brand').fill('Sample')
    await field(form, 'Product name').fill('Workshop printer')
    await field(form, 'Model number').fill('M12')
    await form.getByLabel('Serial number').fill('W12')
  } else if (type === 'On-Call Service') {
    const line = form.locator('.product-line').first()
    await line.getByLabel('Brand Name').fill('Sample')
    await field(line, 'Product').fill('Workshop printer')
    await line.getByLabel('Model Number').fill('M12')
    await line.getByLabel('Product Specification').fill('Duplex')
    await named(form, 'approximateServiceCharge').fill('500')
  }
  await button(form, 'Create ticket').click()
  await form.waitFor({ state: 'hidden' })
}

async function openTicket(page, id) {
  await chooseTicketAction(page, id, 'View Tickets')
  const entry = page.locator('.history-list details').filter({ has: page.locator('summary').filter({ hasText: id }) }).first()
  await entry.waitFor()
  if (!await entry.evaluate(el => el.open)) await entry.locator('summary').first().click()
  const view = entry.locator('.oc-view')
  await view.waitFor()
  return view
}

async function approveTicket(browser, view, id, site, inbox) {
  const panel = view.locator('.oc-approval')
  await panel.getByText(/Not approved/).waitFor()
  await button(panel, 'Send approval email').click()
  await panel.getByText(/Awaiting customer approval/).waitFor()
  assert.equal(inbox.length, 1)
  const invite = inbox.pop()
  assert.equal(invite.to, email)
  const signer = await browser.newPage()
  try {
    await signer.goto(site + '/sign/' + new URL(invite.url).hash)
    await signer.getByText('Review ticket', { exact: true }).click()
    await signer.getByText(id, { exact: true }).waitFor()
    await signer.getByLabel('Customer full name').fill('Sample Buyer')
    await signer.getByRole('checkbox').check()
    const pad = signer.locator('canvas')
    await pad.scrollIntoViewIfNeeded()
    const box = await pad.boundingBox()
    await signer.mouse.move(box.x + 15, box.y + 15)
    await signer.mouse.down()
    await signer.mouse.move(box.x + 110, box.y + 75, { steps: 10 })
    await signer.mouse.up()
    await signer.getByText('Submit Signature', { exact: true }).click()
    await signer.getByText('Confirm signature', { exact: true }).click()
    await signer.getByText(/ticket approval has been saved/).waitFor()
  } finally {
    await signer.close()
  }
}

async function quote(page, view, id, number) {
  await button(view.locator('.oc-docs'), 'Quotation').click()
  const editor = page.locator('.quotation-editor')
  assert.equal(await field(editor, 'Reference').inputValue(), id)
  assert.equal(await field(editor, 'Customer name').inputValue(), name)
  await field(editor, 'Quotation no.').fill(number)
  await field(editor, 'Product name').fill('Workshop printer')
  await field(editor, 'Unit price (₹)').fill('1000')
  await button(editor, 'Save Quotation').click()
  await region(view, 'Linked quotations').getByText(number, { exact: true }).waitFor()
}

async function serviceDocuments(page, view, type) {
  const docs = view.locator('.oc-docs')
  await button(docs, 'Product Receipt').click()
  const receipt = page.locator('dialog.product-receipt')
  await receipt.getByLabel('Service engineer name').fill('Test Engineer')
  if (type === 'AMC') {
    // A registration can cover multiple units. Identify the unit taken in for service.
    await receipt.getByLabel('Service product description').first().fill('Workshop printer M12')
    await receipt.getByLabel('Problem reported by customer').first().fill('Paper jam')
  }
  await receipt.getByLabel('Serial number').first().fill(type === 'AMC' ? 'AMC12' : type === 'Warranty' ? 'W12' : 'UNIT12')
  await receipt.getByLabel('Physical condition').first().fill('Intact')
  await button(receipt, 'Save receipt').click()
  await receipt.getByText('Saved', { exact: true }).waitFor()
  await field(receipt, 'Close').click()
  await region(view, 'Saved product receipt').waitFor()

  await button(docs, 'Service Report').click()
  const report = page.locator('dialog.call-workflow')
  const call = report.getByLabel('Type of service call')
  assert.equal(await call.inputValue(), type)
  assert.ok(!await call.isEditable())
  if (type === 'AMC') await report.getByLabel('Service product description').fill('Workshop printer M12')
  await report.getByLabel('Action taken by the service engineer').fill('Tested printer for ' + type)
  const completed = button(report, 'Completed')
  if ((await completed.getAttribute('aria-pressed')) !== 'true') await completed.click()
  await button(report, 'Save Report').click()
  await report.getByText('Report saved', { exact: true }).waitFor()
  await button(report, 'Back to tickets').click()
  await region(view, 'Saved service report').waitFor()
}

async function deliver(page, view, type, number) {
  await button(view.locator('.oc-docs'), 'Delivery Challan').click()
  const project = type === 'Project'
  const editor = page.locator(project ? 'dialog.dc-editor' : 'dialog.delivery-challan')
  if (project) {
    await button(page.locator('dialog.dc-directory'), 'New Delivery Challan').click()
    assert.equal(await editor.locator('.dc-quote option:checked').innerText(), number)
    await field(editor, 'Delivery person').fill('Test Engineer')
    await editor.getByLabel('Serial numbers').fill('UNIT12')
  } else {
    await editor.getByLabel('Discrepancies').fill('None')
    await editor.getByLabel('Mode of transport').fill('Van')
    await editor.getByLabel('Delivery person’s name').fill('Test Engineer')
    await editor.getByLabel('Delivery person’s contact number').fill('9000000002')
    if (type === 'Sales') {
      assert.equal(await editor.getByLabel('Quotation no.').inputValue(), number)
      await editor.getByLabel('Physical condition').fill('New')
    } else {
      assert.equal(await editor.getByLabel('Work completed').inputValue(), 'Tested printer for ' + type)
      await editor.getByLabel('Payment status').fill('Paid')
      await editor.getByLabel('Condition at handover').fill('Working')
    }
  }
  await button(editor, 'Save challan').click()
  await editor.getByText('Saved', { exact: true }).waitFor()
  await field(editor, 'Close').click()
  await region(view, 'Saved delivery challan').waitFor()
}

async function checkDocuments(view, record) {
  const { type, quote, challan, receipt } = record
  await region(view, 'Linked quotations').getByText(quote, { exact: true }).waitFor()
  assert.equal(await view.locator('.linked-quote-row').count(), 1)
  await region(view, 'Saved delivery challan').getByText(challan, { exact: true }).waitFor()
  if (isService(type)) {
    await region(view, 'Saved product receipt').getByText(receipt, { exact: true }).waitFor()
    await region(view, 'Saved service report').getByText(record.id, { exact: true }).waitFor()
  } else {
    if (type === 'Project') {
      await region(view, 'Saved service report').getByText('View Report').waitFor()
      await button(view, 'Service Report').waitFor()
    } else {
      assert.equal(await region(view, 'Saved service report').count(), 0)
      assert.equal(await button(view, 'Service Report').count(), 0)
    }
    assert.equal(await region(view, 'Saved product receipt').count(), 0)
    assert.equal(await button(view, 'Product Receipt').count(), 0)
  }
}

async function createDocuments(page, origin, admin, type, records) {
  await createTicket(page, origin, type)
  const [tickets] = await admin.query('SELECT id, customer, status, email FROM tickets')
  assert.equal(tickets.length, records.length + 1)
  const ticket = tickets.find(t => !records.some(r => r.id === t.id))
  assert.equal(ticket.status, 'Pending')
  assert.equal(ticket.email, email)
  assert.ok(ticket.id.endsWith(type === 'Sales' ? 'SA' : type === 'Project' ? 'PR' : 'SE'))
  const id = ticket.id
  await page.goto(origin + '/#tickets')
  await page.reload()
  const view = await openTicket(page, id)
  const number = 'P5A-' + (records.length + 1)
  await quote(page, view, id, number)
  if (type === 'Sales' || type === 'Project') {
    // Simulate prior dispatch in this disposable database, then use the real acceptance API.
    const [[row]] = await admin.execute('SELECT id FROM quotation_records WHERE quoteNumber=?', [number])
    const signature = { sealed: false, strokes: [[[10, 10], [50, 80], [150, 10]]] }
    await admin.execute(`UPDATE quotation_records SET details=JSON_SET(details,'$.emailedAt',?,
      '$.signature',JSON_EXTRACT(?,'$'),'$.signer','Test') WHERE id=?`,
      [new Date().toISOString(), JSON.stringify(signature), row.id])
    await region(view, 'Linked quotations').getByText('View Quotation').click()
    const drawer = page.locator('.ticket-quotes')
    await button(drawer, 'Accept Quotation').click()
    await drawer.waitFor({ state: 'hidden' })
  }
  if (isService(type)) await serviceDocuments(page, view, type)
  await deliver(page, view, type, number)
  const table = type === 'Project' ? 'project_delivery_challans' : 'delivery_challans'
  const [[{ challanNo }]] = await admin.query('SELECT challanNo FROM ?? WHERE ticketId=?', [table, id])
  const [[receipt]] = await admin.execute('SELECT receiptNo FROM product_receipts WHERE ticketId=?', [id])
  const record = { type, id, quote: number, challan: challanNo, receipt: receipt?.receiptNo }
  await checkDocuments(view, record)
  records.push(record)
  console.log('PASS', type, 'created, linked quotation and applicable documents', id)
}

async function finish(page, browser, origin, site, inbox, record) {
  const { type, id } = record
  await page.goto(origin + '/#tickets')
  let view = await openTicket(page, id)
  await checkDocuments(view, record)
  await approveTicket(browser, view, id, site, inbox)
  await page.reload()
  view = await openTicket(page, id)
  await button(view, 'View signature').waitFor()
  for (const action of ['Completed', 'Job Reopen', 'Completed']) {
    await button(view, action).click()
    const status = action === 'Job Reopen' ? 'Pending' : 'Completed'
    await view.locator('.oc-status button[aria-pressed=true]').filter({ hasText: status }).waitFor()
    const response = await fetch(origin + '/api/tickets/' + encodeURIComponent(id) + '?view=history')
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.equal(data.status, status)
    assert.equal(data.ticketApproval.signer, 'Sample Buyer')
    assert.ok(data.ticketApproval.strokes.length)
  }
  await page.reload()
  view = await openTicket(page, id)
  await checkDocuments(view, record)
  await button(view, 'View signature').waitFor()
  console.log('PASS', type, 'customer approval, completion, reopening, re-completion and document retention')
}

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[db]] = await admin.query('SELECT DATABASE() AS name, @@port AS port')
  assert.equal(db.name, 'synthetic')
  assert.notEqual(Number(db.port), 3306)
  const settings = {
    PUBLIC_APP_URL: 'https://sign.example.invalid', AGREEMENT_SMTP_HOST: 'smtp.invalid',
    AGREEMENT_SMTP_USER: 'staff@example.invalid', AGREEMENT_SMTP_PASS: 'fixture',
  }
  const inbox = []
  let nextInvite = 0
  const capture = async (_, target, url) => {
    inbox.push({ to: target.agreement.recipient, url })
    nextInvite = Date.now() + 61000
  }
  const transfers = () => liveTransfers(hostPool, signingConfig(settings))
  const { origin } = await serve(url => host.before(hostPool, {
    signatures: staffRoutes(transfers(), { ...settings, SIGNING_STAFF_ORIGIN: url }, capture),
  }), { worker: false })
  const site = await serve(url => publicSite(transfers(), { origin: url }), { signing: true, worker: false })
  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const errors = []
  async function session(run) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('dialog', async d => {
      if (d.type() === 'alert') errors.push(d.message())
      await d.accept()
    })
    try {
      await run(page)
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error('Workflow alerts', errors, await page.getByRole('alert').allTextContents())
      throw error
    } finally {
      await page.close()
    }
  }
  try {
    await session(page => customer(page, origin))
    const records = []
    for (const type of types) {
      await session(page => createDocuments(page, origin, admin, type, records))
    }
    for (const record of records) {
      // All tickets share one recipient. Respect the real per-address resend interval.
      await pause(Math.max(0, nextInvite - Date.now()))
      await session(page => finish(page, browser, origin, site.origin, inbox, record))
    }
    await session(async page => {
      await page.goto(origin + '/#customer-register')
      await page.locator('.customer-summary').click()
      const rows = page.locator('.customer-activity tbody tr')
      await rows.nth(types.length - 1).waitFor()
      assert.deepEqual((await rows.locator('th').allTextContents()).sort(), records.map(r => r.id).sort())
      assert.equal(await rows.locator('[data-status="Completed"]').count(), types.length)
    })
    const [customers] = await admin.query('SELECT customer FROM customers')
    assert.equal(customers.length, 1)
    const [[{ total }]] = await admin.execute('SELECT COUNT(*) AS total FROM tickets WHERE customer=?', [customers[0].customer])
    assert.equal(total, types.length)
    console.log('PASS one edited customer, five completed tickets and matching customer history')
  } finally {
    await browser.close()
  }
})
