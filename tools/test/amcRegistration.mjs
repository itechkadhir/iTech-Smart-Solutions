import { stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  await admin.query(
    "INSERT INTO customers(customer,name,contact,mobile,whatsapp,email,address) VALUES ('C12','Arjun Systems','Arjun Kumar','9000000000','','arjun@example.com','12 Lake Road, Chennai')",
  )
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1250, height: 1600 } })
    page.setDefaultTimeout(4800)
    page.on('pageerror', (e) => console.error(e.message))
    page.on('dialog', async (d) => {
      console.log(d.message())
      await d.accept()
    })
    page.on('response', async (r) => {
      if (!r.ok() && r.url().includes('/tickets'))
        console.log(r.status(), r.url(), (await r.text().catch(() => 'closed')).slice(0, 140))
    })
    await page.goto(origin + '/#new-ticket')
    const ticket = page.locator('.new-ticket.ticket-editor')
    await ticket.locator('[name=requestType]').selectOption('Service')
    await ticket.locator('[name=serviceType]').selectOption('AMC')
    await ticket.getByText('AMC Registration', { exact: true }).click()
    const form = page.locator('.amc-registration')
    await form.getByLabel('Search customers').fill('Arjun')
    await form.getByLabel('Select customer Arjun Systems').click()
    const field = (name) => form.getByLabel(name, { exact: true })
    assert.equal(await field('Customer signatory').inputValue(), 'Arjun Kumar')
    await field('Start date').fill('2027-01-01')
    await field('Expiry date').fill('2027-12-31')
    assert.equal(await field('AMC period').inputValue(), '1 Year')
    await field('Preventive maintenance visits').fill('4')
    await field('Breakdown calls').fill('6')
    assert.equal(await field('Total calls').inputValue(), '10')
    await field('Description').fill('Microtek Inverter')
    await field('Model number').fill('EB 900')
    await field('HSN code').fill('85044010')
    await field('Serial number').fill('89954622')
    await field('Rate (₹)').fill('5800')
    await field('Authorized signatory').fill('Ravi Kumar')
    await form.getByText('Add product').click()
    await form.getByText('Remove product 2').click()
    await form.getByText('₹6,844.00').waitFor()
    if (process.env.AMC_SCREEN) await form.screenshot({ path: process.env.AMC_SCREEN })
    await form.getByText('Add product').click()
    await field('Brand Name').last().fill('HP')
    await field('Description').last().fill('Printer')
    await field('Model number').last().fill('M100')
    await field('Serial number').last().fill('P100')
    await field('Rate (₹)').last().fill('100')
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 750 })
      const over = await form.evaluate((el) =>
        [el, ...el.querySelectorAll('.ticket-fields,.ticket-section,.ticket-footer')]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      )
      assert.deepEqual(over, [])
    }
    await field('Add company seal').check()
    await form.getByText('Sign on Device').last().click()
    await page.locator('.engineer-pad').waitFor()
    assert.ok(await page.locator('.engineer-pad').getByRole('checkbox').first().isChecked())
    await page.locator('.engineer-pad').getByText('Cancel').click()
    await page.locator('.amc-contract').getByText('Export PDF').waitFor()
    const [[row]] = await admin.query(
      'SELECT t.id,t.amcNumber,t.customer,c.details FROM tickets t JOIN amc_contracts c ON c.ticketId=t.id',
    )
    assert.equal(row.customer, 'C12')
    assert.ok(row.amcNumber.endsWith('/AMC-0001'))
    assert.equal(
      (typeof row.details === 'string' ? JSON.parse(row.details) : row.details).items[0].serial,
      '89954622',
    )
    const bad = await fetch(origin + '/api/amc-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'AMC',
        amcType: 'New AMC',
        name: 'Invalid draft',
        registration: {},
        products: [],
      }),
    })
    assert.equal(bad.status, 400)
    for (const table of ['customers', 'tickets', 'amc_contracts'])
      assert.equal((await admin.query('SELECT COUNT(*) n FROM ' + table))[0][0].n, 1)
    await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
    await page.waitForURL('**/#tickets')
    await page.getByRole('button', { name: 'New Ticket', exact: true }).click()
    await ticket.locator('[name=requestType]').selectOption('Service')
    await ticket.locator('[name=serviceType]').selectOption('AMC')
    await ticket.locator('[name=name]').fill('New Customer')
    await ticket.locator('[name=address]').fill('Chennai')
    await ticket.getByText('AMC Registration', { exact: true }).click()
    assert.equal(await field('Customer name').inputValue(), 'New Customer')
    await form.getByRole('combobox', { name: 'Customer type' }).selectOption('Individual')
    assert.equal(await field('GST number').count(), 0)
    await field('Start date').fill('2027-01-01')
    await field('Expiry date').fill('2027-12-31')
    await field('Preventive maintenance visits').fill('2')
    await field('Breakdown calls').fill('0')
    await field('Description').fill('Printer')
    await field('Rate (₹)').fill('500')
    await field('Authorized signatory').fill('Test')
    await form.getByText('Save AMC').click()
    await page.locator('.amc-contract').getByText('Export PDF').waitFor()
    for (const table of ['customers', 'tickets', 'amc_contracts'])
      assert.equal((await admin.query('SELECT COUNT(*) n FROM ' + table))[0][0].n, 2)
    await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
    await page.waitForURL('**/#tickets')
    const original = async () =>
      (
        await admin.execute(
          'SELECT details,revision,signedPdf FROM amc_contracts WHERE contractNo=?',
          [row.amcNumber],
        )
      )[0][0]
    const before = await original()
    const post = (url, body) =>
      fetch(origin + '/api/' + url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    assert.equal(
      (await post('amc-lookup', { number: row.amcNumber, customer: 'different' })).status,
      409,
    )
    for (const renewal of [false, true]) {
      const mode = renewal ? 'AMC Renewal' : 'Existing AMC'
      await page.setViewportSize({ width: 1250, height: 1750 })
      await page.getByRole('button', { name: 'New Ticket', exact: true }).click()
      await ticket.locator('[name=requestType]').selectOption('Service')
      await ticket.locator('[name=serviceType]').selectOption('AMC')
      await ticket.getByText(mode, { exact: true }).click()
      await ticket.getByRole('button', { name: 'Open ' + mode }).click()
      const number = field(renewal ? 'Previous AMC number' : 'AMC number')
      await number.fill('Unknown')
      await form.getByText('Find AMC').click()
      await form.getByText(/No saved contract/).waitFor()
      await number.fill(row.amcNumber)
      await form.getByText('Find AMC').click()
      await page.waitForFunction(
        () => document.querySelector('.amc-registration input[type=tel]')?.value === '9000000000',
      )
      assert.equal(await field('Customer name').inputValue(), 'Arjun Systems')
      assert.equal(await field('Serial number').first().inputValue(), '89954622')
      if (renewal) {
        assert.equal(await field('Serial number').last().inputValue(), 'P100')
        await form.getByText('Remove product 2').click()
        assert.equal(await field('Start date').inputValue(), '2028-01-01')
        assert.equal(await field('Expiry date').inputValue(), '2028-12-31')
        await field('Authorized signatory').fill('Ravi Kumar')
        const consent = form.locator('[name=confirmed]')
        assert.ok(!(await consent.isChecked()))
        await consent.check()
        await field('Rate (₹)').fill('6200')
        assert.ok(!(await consent.isChecked()))
        await consent.check()
      } else {
        await form.locator('[name=productIndex]').selectOption('1')
        assert.equal(await field('Model number').inputValue(), 'M100')
        assert.equal(await field('Serial number').inputValue(), 'P100')
        await form.locator('[name=productIndex]').selectOption('0')
        assert.equal(await field('Model number').inputValue(), 'EB 900')
        await field('Problem description').fill('The inverter switches off during a power cut.')
        await field('Requested date').fill('2027-06-15')
        await field('Requested time').fill('11:00')
        await form.locator('[name=priority]').selectOption('High')
        const pdf = await fetch(
          origin +
            '/api/tickets/' +
            encodeURIComponent(row.id) +
            '/amc/pdf?revision=' +
            before.revision,
        )
        assert.equal(pdf.status, 200)
      }
      if (process.env.AMC_SCREEN)
        await form.screenshot({
          path: process.env.AMC_SCREEN.replace('.png', renewal ? '-renewal.png' : '-existing.png'),
        })
      for (const width of [320, 390, 768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 750 })
        assert.deepEqual(
          await form.evaluate((el) =>
            [el, ...el.querySelectorAll('.ticket-section,.ticket-fields,.ticket-footer')]
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
          ),
          [],
        )
      }
      const response = page.waitForResponse((r) => r.url().endsWith('/api/amc-registrations'))
      await form
        .getByRole('button', { name: renewal ? 'Renew AMC' : 'Create ticket', exact: true })
        .click()
      const saved = await response
      assert.equal(saved.status(), 201, await saved.text())
      const result = await saved.json()
      assert.equal(result.amcNumber, row.amcNumber)
      assert.equal(result.amcType, mode)
      const url = origin + '/api/tickets/' + encodeURIComponent(result.id)
      const history = await (await fetch(url + '?view=history')).json()
      const report = await (await fetch(url + '/report?editor=1')).json()
      assert.deepEqual(report.amc, history.amc)
      assert.equal(history.amc.status, renewal ? 'renewal' : 'unverified')
      assert.equal(history.amc.expiry, renewal ? '2028-12-31' : '2027-12-31')
      if (!renewal) assert.equal(history.amc.number, row.amcNumber)
      const payload = saved.request().postDataJSON()
      assert.ok(payload.submissionId)
      const repeat = await post('amc-registrations', payload)
      assert.equal(repeat.status, 200)
      assert.deepEqual(await repeat.json(), { id: result.id })
      // A new submission must still pass the original contract checks.
      payload.submissionId = crypto.randomUUID()
      payload.registration.revision = 'stale'
      assert.equal((await post('amc-registrations', payload)).status, 409)
      if (renewal) {
        payload.registration.revision = before.revision
        payload.registration.confirmed = false
        assert.equal((await post('amc-registrations', payload)).status, 400)
        const state = await (
          await fetch(origin + '/api/tickets/' + encodeURIComponent(result.id) + '/amc')
        ).json()
        assert.ok(state.contract.confirmedAt && state.contract.number.endsWith('/AMC-0003'))
        assert.equal(state.contract.previous, row.amcNumber)
        assert.equal(history.amc.number, state.contract.number)
        assert.equal(state.contract.items[0].rate, '6200')
        assert.ok(!state.contract.customerInk && !state.contract.authorizedInk)
        await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
      } else {
        assert.equal(result.product, 'Microtek Inverter')
        assert.equal(result.priority, 'High')
        assert.match(result.issue, /power cut/)
        assert.ok(result.promisedAt)
      }
      await page.waitForURL('**/#tickets')
      assert.deepEqual(await original(), before)
    }
    assert.equal((await admin.query('SELECT COUNT(*) n FROM tickets'))[0][0].n, 4)
    assert.equal((await admin.query('SELECT COUNT(*) n FROM amc_contracts'))[0][0].n, 3)
    console.log(
      'PASS existing AMC and renewal, responsive layout, price changes, confirmation, stale records, original unchanged',
    )
    console.log(
      'PASS new registration, customer lookup, responsive layout, charges, sign on device, seal and rollback',
    )
  } finally {
    await browser.close()
  }
})
