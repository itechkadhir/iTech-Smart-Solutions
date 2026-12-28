import { stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const post = async (body) => {
    const res = await fetch(origin + '/api/amc-history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, 200, await res.clone().text())
    return res.json()
  }
  assert.equal((await post({})).total, 0)
  const day = (i) => new Date(Date.now() + 330 * 60000 + i * 86400000).toISOString().slice(0, 10)
  const names = [
    'Arjun Systems',
    'Priya Kumar',
    'Ravi Menon',
    'Meera Shah',
    'Karthik Raj',
    'Anu Nair',
    'Vijay Anand',
    'Divya Ravi',
    'Ajay Kumar',
    'Neha Roy',
    'First Client',
  ]
  const products = [
    'Microtek Inverter',
    'HP Printer',
    'Dell Laptop',
    'CCTV System',
    'APC UPS',
    'Canon Printer',
    'Lenovo Laptop',
    'Network Switch',
    'Epson Printer',
    'Wi-Fi Router',
    'Cable',
  ]
  for (const [i, name] of names.entries()) {
    const number = 'iTSS2026-2027/AMC-' + String(48 - i).padStart(4, '0')
    const id = 'ticket-' + i
    const item = {
      description: products[i],
      model: 'Model',
      serial: 'S1',
      quantity: '1',
      rate: '5800',
      hsn: '85044010',
    }
    const d = {
      number,
      ticketId: id,
      customer: {
        key: 'customer-' + i,
        name,
        mobile: '9000000000',
        email: 'sample@example.invalid',
      },
      address: 'Chennai',
      gst: '',
      type: 'New',
      receiver: name,
      person: 'Demo',
      visits: '4',
      breakdowns: '6',
      category: i % 3 === 2 ? 'Non-Comprehensive' : 'Comprehensive',
      date: day(-i),
      time: '10:00',
      start: day([0, 3].includes(i) ? 5 : i === 1 ? 0 : -365),
      expiry: day([5, 8].includes(i) ? -1 : i === 2 ? 0 : 250),
      items: i === 10 ? [item, { ...item, description: 'Second Monitor' }] : [item],
    }
    await admin.query(
      "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,?,?,?,'9000000000','','Chennai','IT','Normal','AMC','','','','',NOW(),'Pending')",
      [id, d.customer.key, name, name],
    )
    await admin.query(
      'INSERT INTO amc_contracts (ticketId,contractNo,details,revision) VALUES (?,?,?,UUID())',
      [id, number, JSON.stringify(d)],
    )
  }
  const result = await post({})
  assert.equal(result.total, 11)
  assert.equal(result.rows.length, 10)
  assert.deepEqual(
    result.rows.slice(0, 3).map((r) => r.status),
    ['Upcoming', 'Active', 'Active'],
  )
  for (const term of ['SECOND monitor', 'AMC-0038', 'first client'])
    assert.equal((await post({ term })).rows[0].ticketId, 'ticket-10')
  assert.equal((await post({ statuses: ['Expired'] })).total, 2)
  assert.equal((await post({ category: 'Non-Comprehensive', kind: 'New' })).total, 3)
  assert.equal((await post({ sort: 'az' })).rows[0].name, 'Ajay Kumar')
  assert.equal((await post({ batch: 2 })).rows.length, 1)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1586, height: 992 } })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => console.log(e.message))
    await page.goto(origin + '/#tickets')
    await page.getByRole('link', { name: 'AMC', exact: true }).click()
    const area = page.locator('.amc-history')
    const rows = area.locator('article')
    await rows.nth(9).waitFor()
    if (process.env.AMC_SCREEN)
      await page.screenshot({ path: process.env.AMC_SCREEN, fullPage: true })
    assert.equal(await rows.count(), 10)
    await rows.first().locator('.customer-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'Edit AMC', exact: true }).click()
    const listEditor = page.locator('.amc-edit')
    assert.equal(await listEditor.getByLabel('Customer name').inputValue(), 'Arjun Systems')
    await listEditor.getByLabel('Close', { exact: true }).click()
    await area.getByLabel('Page 2', { exact: true }).click()
    await area.getByText('First Client', { exact: true }).waitFor()
    const search = area.getByLabel('Search AMC history')
    await search.fill('HP Printer')
    await area.getByText('Priya Kumar').waitFor()
    assert.equal(await rows.count(), 1)
    await search.fill('')
    await rows.nth(9).waitFor()
    await area.locator('.record-filter').click()
    await area.locator('.filter-popup').getByText('Expired', { exact: true }).click()
    await area
      .locator('.customer-pages')
      .getByText(/of 2 contracts/)
      .waitFor()
    await area.getByText('Reset filters', { exact: true }).click()
    await page.keyboard.press('Escape')
    await rows.nth(9).waitFor()
    await area.getByLabel('Sort By', { exact: true }).selectOption('az')
    await rows.first().getByText('Ajay Kumar').waitFor()
    await area.getByLabel('Filter contracts').click()
    await area.getByRole('combobox', { name: 'Category' }).selectOption('Non-Comprehensive')
    await area
      .locator('.customer-pages')
      .getByText(/of 3 contracts/)
      .waitFor()
    await area.locator('.ticket-search-filters button').click()
    await rows.nth(9).waitFor()
    await area.getByLabel('Filter contracts').click()
    for (const grid of [false, true]) {
      if (grid) {
        await area.getByLabel('Grid view').click()
        assert.equal(await rows.locator('.card-issue .amc-category').count(), 10)
        assert.equal(await rows.locator('.card-details time').count(), 20)
        assert.match(await rows.first().locator('.card-details').innerText(), /Start: .+\s+Expiry: /)
      }
      for (const width of [320, 390, 768, 1024, 1210, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        const bad = await area.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll(
              '.ticket-rows,article,.ticket-search-bar,.history-title,.ticket-state,.card-issue,.card-details,.row-customer',
            ),
          ]
            .filter((n) => n.scrollWidth > n.clientWidth + 2)
            .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
        )
        assert.deepEqual(bad, [], width + ' ' + JSON.stringify(bad))
        if (grid) {
          const first = await rows.first().boundingBox()
          const second = await rows.nth(1).boundingBox()
          if (width === 1440) assert.equal(first.y, second.y)
          if (width <= 768) assert.ok(second.y >= first.y + first.height)
        }
      }
    }
    if (process.env.AMC_SCREEN)
      await page.screenshot({ path: process.env.AMC_SCREEN.replace('.png', '-grid.png'), fullPage: true })
    for (const [action, selector] of [
      ['Renew AMC', '.amc-registration'],
      ['Create service ticket', '.amc-registration'],
      ['View AMC', '.amc-view'],
    ]) {
      await rows.first().locator('.customer-menu-trigger').click()
      await page.getByRole('menuitem', { name: action, exact: true }).click()
      const dialog = page.locator(selector)
      await dialog.waitFor()
      if (selector === '.amc-view') {
        await dialog.getByText('Expired', { exact: true }).waitFor()
        await dialog.getByText('₹6,844.00').waitFor()
        await dialog.getByTitle('Manage contract and signatures').click()
        await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
        continue
      }
      if (selector === '.amc-registration')
        assert.equal(
          await dialog.getByLabel('Customer name', { exact: true }).inputValue(),
          'Ajay Kumar',
        )
      await dialog.getByLabel('Close', { exact: true }).click()
      await rows.nth(9).waitFor()
    }
    for (const action of ['Renew AMC', 'Create service ticket', 'Customer', 'Authorized signatory']) {
      await rows.filter({ hasText: 'First Client' }).locator('.customer-menu-trigger').click()
      await page.getByRole('menuitem', { name: 'View AMC' }).click()
      const view = page.locator('.amc-view')
      await view.getByText('Second Monitor').waitFor()
      await view.getByText('₹13,688.00').waitFor()
      if (action === 'Customer' || action === 'Authorized signatory') {
        await view.getByText('Sign on Device').nth(action === 'Customer' ? 0 : 1).click()
        const pad = page.locator('.device-review')
        await pad.getByText(action + ' signature', { exact: true }).waitFor()
        await pad.getByText('Cancel', { exact: true }).click()
        await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
        continue
      }
      if (action === 'Renew AMC') {
        for (const width of [320, 390, 768, 1024, 1536]) {
          await page.setViewportSize({ width, height: 1024 })
          assert.equal(await view.evaluate(el => el.scrollWidth - el.clientWidth), 0)
          if (process.env.AMC_SCREEN && [390, 1536].includes(width))
            await page.screenshot({ path: process.env.AMC_SCREEN.replace('.png', '-view-' + width + '.png') })
        }
      }
      await view.getByRole('button', { name: action }).click()
      const registration = page.locator('.amc-registration')
      assert.equal(await registration.getByLabel('Customer name', { exact: true }).inputValue(), 'First Client')
      await registration.getByLabel('Close', { exact: true }).click()
    }
    const arjun = rows.filter({ hasText: 'Arjun Systems' })
    async function editContract() {
      await arjun.locator('.customer-menu-trigger').click()
      await page.getByRole('menuitem', { name: 'Edit AMC', exact: true }).click()
      const editor = page.locator('.amc-edit')
      await editor.waitFor()
      return editor
    }
    const editor = await editContract()
    const field = name => editor.getByLabel(name, { exact: true })
    for (const label of ['Ticket number', 'Customer name', 'AMC contract number', 'Total calls'])
      assert.equal(await field(label).isEditable(), false)
    const before = await (await fetch(origin + '/api/tickets/ticket-0/amc')).json()
    await page.setViewportSize({ width: 1450, height: 1760 })
    if (process.env.AMC_SCREEN)
      await editor.screenshot({ path: process.env.AMC_SCREEN.replace('.png', '-edit.png') })
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      assert.equal(await editor.locator('.ticket-fields').evaluate(el => el.scrollWidth - el.clientWidth), 0)
    }
    await field('Address').fill('Edited address')
    await field('Preventive maintenance visits').fill('5')
    assert.equal(await field('Total calls').inputValue(), '11')
    await field('Rate (₹)').fill('6000')
    await editor.getByText('₹7,080.00').waitFor()
    await editor.getByText('Add product').click()
    await editor.getByText('Remove product 2').click()
    await editor.getByText('PM', { exact: true }).click()
    assert.equal(await editor.getByText('Sign on Device').first().isDisabled(), true)
    await editor.getByText('Save changes', { exact: true }).click()
    await editor.getByText('Sign on Device').first().click()
    await page.locator('.device-review').getByText('Cancel').click()
    await field('Close').click()
    const after = await (await fetch(origin + '/api/tickets/ticket-0/amc')).json()
    assert.deepEqual(after.contract, {
      ...before.contract, address: 'Edited address', visits: '5', time: '22:00',
      items: [{ ...before.contract.items[0], rate: '6000' }],
    })
    await editContract()
    assert.equal(await field('Address').inputValue(), 'Edited address')
    await field('Add company seal').check()
    await editor.getByText('Sign on Device').last().click()
    const signing = page.locator('.device-review')
    assert.ok(await signing.getByLabel('Add company seal to this signature').isChecked())
    await signing.getByRole('checkbox').last().check()
    const canvas = signing.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 30, box.y + 70)
    await page.mouse.down()
    await page.mouse.move(box.x + 100, box.y + 20, { steps: 8 })
    await page.mouse.move(box.x + 200, box.y + 80, { steps: 8 })
    await page.mouse.up()
    await signing.getByText('Confirm signature').click()
    const locked = page.locator('.amc-contract.service-report')
    await locked.getByText('Clear signature').waitFor()
    assert.ok(await locked.getByLabel('Start date').isDisabled())
    page.once('dialog', dialog => dialog.accept())
    await locked.getByText('Clear signature').click()
    await editor.waitFor()
    assert.ok(await field('Start date').isEditable())
    await field('Address').fill('Discarded change')
    page.once('dialog', dialog => dialog.accept())
    await field('Close').click()
    const discarded = await (await fetch(origin + '/api/tickets/ticket-0/amc')).json()
    assert.deepEqual(discarded.contract, after.contract)
    await area.getByText('New AMC', { exact: true }).click()
    await page.locator('.amc-registration').waitFor()
    const form = page.locator('.amc-registration')
    for (const [field, value] of Object.entries({
      'Customer name': 'History customer',
      Address: 'Test address',
      'Start date': day(0),
      'Expiry date': day(365),
      'Preventive maintenance visits': '2',
      'Breakdown calls': '3',
      Description: 'New printer',
      'Rate (₹)': '1000',
      'Authorized signatory': 'Demo',
    })) {
      await form.getByLabel(field, { exact: true }).fill(value)
    }
    await form.getByText('Save AMC').click()
    await page.locator('.amc-contract').getByLabel('Close', { exact: true }).click()
    await area.getByText('History customer', { exact: true }).waitFor()
    assert.equal((await post({})).total, 12)
    const created = (await post({ term: 'History customer' })).rows[0]
    const url = origin + '/api/tickets/' + encodeURIComponent(created.ticketId) + '/amc'
    const original = await (await fetch(url)).json()
    const remove = revision => fetch(url, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-Record-Version': revision },
      body: '{}',
    })
    assert.equal((await remove('outdated')).status, 409)
    const lookup = route => fetch(origin + '/api/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        number: created.contractNo, term: created.contractNo, customer: original.contract.customer.key,
      }),
    })
    assert.equal((await (await lookup('amc-references')).json()).length, 1)
    await admin.execute("UPDATE tickets SET amcNumber=? WHERE id='ticket-1'", [created.contractNo])
    assert.equal((await remove(created.revision)).status, 409)
    await admin.execute("UPDATE tickets SET amcNumber=NULL WHERE id='ticket-1'")
    for (const view of ['Grid', 'List']) {
      await area.getByLabel(view + ' view').click()
      await rows.filter({ hasText: 'History customer' }).locator('.customer-menu-trigger').click()
      await page.getByRole('menuitem', { name: 'Delete AMC' }).click()
      const dialog = page.getByRole('dialog', { name: 'Delete AMC?' })
      await dialog.getByText(created.contractNo).waitFor()
      if (view === 'Grid') {
        await dialog.getByText('Cancel').click()
        assert.equal((await post({})).total, 12)
      } else await dialog.getByRole('button', { name: 'Delete AMC' }).click()
    }
    await page.locator('.delete-customer').waitFor({ state: 'hidden' })
    await rows.nth(9).waitFor()
    assert.equal((await post({})).total, 11)
    assert.equal((await post({ term: created.contractNo })).total, 0)
    assert.equal((await lookup('amc-lookup')).status, 404)
    assert.deepEqual(await (await lookup('amc-references')).json(), [])
    assert.equal((await fetch(url)).status, 410)
    assert.equal((await remove(created.revision)).status, 409)
    const [[archive]] = await admin.execute(
      'SELECT details FROM amc_contracts JOIN tickets ON tickets.id=amc_contracts.ticketId WHERE ticketId=?',
      [created.ticketId],
    )
    const { deletedAt, ...retained } =
      typeof archive.details === 'string' ? JSON.parse(archive.details) : archive.details
    assert.ok(deletedAt)
    assert.deepEqual(retained, original.contract)
    console.log(
      'PASS AMC history, actions, registration, editing, cancel, soft deletion, stale and linked safeguards',
    )
  } finally {
    await browser.close()
  }
})
