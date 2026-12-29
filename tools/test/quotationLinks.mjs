import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { newQuotation } from '../../frontend/src/quotation.js'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const post = (path, body) =>
    fetch(origin + '/api/quotations' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
  const id = 'iTSS2026-2027/0048SA'
  for (const [number, name] of [
    [48, 'Arjun Systems'],
    [47, 'Priya Kumar'],
    [46, 'Delta Office'],
  ]) {
    await admin.execute(
      `INSERT INTO tickets (id,customer,name,contact,mobile,email,address,gst,department,priority,requestType,product,brand,model,issue,date,status)
       VALUES (?,?,?,'Arjun Kumar','9000000000','arjun@example.com','12 Lake Road, Chennai 600042','GST123','IT','Normal','Product sales','','','','Microtek Inverter',?,'Pending')`,
      [
        'iTSS2026-2027/00' + number + 'SA',
        'cust-' + number,
        name,
        '2026-12-' + (number - 20) + ' 04:30:00',
      ],
    )
  }
  const linked = async () => {
    const response = await post('/history', { ticketId: id, includeCounts: false })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
    page.setDefaultTimeout(5500)
    page.on('pageerror', (err) => console.log(err.message))
    page.on('response', (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const editor = page.locator('.quotation-editor')
    const field = (name) => editor.getByLabel(name, { exact: true })
    const shot = async (name) => {
      if (process.env.LINK_SCREEN)
        await page.screenshot({ path: process.env.LINK_SCREEN + name + '.png' })
    }
    await page.goto(origin + '/#quotation')
    await button('New Quotation').click()
    const search = editor.getByRole('combobox', { name: /Search by ticket/ })
    await search.fill('004')
    const option = editor.getByRole('option', { name: /Arjun Systems/ })
    await option.waitFor()
    await shot('search')
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 980 })
      assert.ok(
        await editor
          .locator('.ticket-fields')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
    }
    await search.press('Enter')
    await editor.getByText('Filled from ticket').waitFor()
    await shot('filled')
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 980 })
      assert.ok(
        await editor
          .locator('.ticket-fields')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
    }
    for (const [label, value] of [
      ['Customer name', 'Arjun Systems'],
      ['Contact person', 'Arjun Kumar'],
      ['Contact number', '9000000000'],
      ['Email ID', 'arjun@example.com'],
      ['Address', '12 Lake Road, Chennai 600042'],
      ['GSTIN', 'GST123'],
      ['Reference', id],
    ])
      assert.equal(await field(label).inputValue(), value)
    await button('Unlink').click()
    assert.equal(await field('Customer name').inputValue(), 'Arjun Systems')
    await search.fill('0048')
    await option.click()
    await field('Quotation no.').fill('Q-2026-0142')
    await field('Product name').fill('Microtek Inverter')
    await field('Unit price (₹)').fill('5800')
    await button('Save Quotation').click()
    await editor.waitFor({ state: 'hidden' })
    const saved = (await linked()).rows[0].quote
    assert.equal(saved.ticketId, id)
    assert.equal(saved.ticketDate, '2026-12-28')
    assert.equal(
      (await post('', { quote: { ...saved, ticketCustomer: 'wrong' }, revision: 1 })).status,
      409,
    )
    await page.goto(origin + '/#tickets')
    await page
      .getByLabel('Actions for ticket ' + id, { exact: true })
      .first()
      .click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    const panel = page.getByRole('region', { name: 'Linked quotations', exact: true })
    await panel.getByText(saved.number).waitFor()
    assert.equal(await panel.getByRole('button', { name: 'New Quotation' }).count(), 0)
    await panel.scrollIntoViewIfNeeded()
    await shot('ticket')
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 980 })
      assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
    await page.locator('.oc-docs').getByRole('button', { name: 'Quotation', exact: true }).click()
    await editor.getByText(id).waitFor()
    assert.equal(await editor.locator('section.quote-terms, .quote-brand').count(), 0)
    const secondNumber = 'Q-2026-0143'
    await field('Quotation no.').fill(secondNumber)
    await field('Product name').fill('Second item')
    await field('Unit price (₹)').fill('100')
    await editor.getByText('Save Quotation').click()
    await panel.locator('.linked-quote-row').nth(1).waitFor()
    const view = page.locator('.quotation-view')
    for (const number of [saved.number, secondNumber]) {
      const row = panel.locator('.linked-quote-row').filter({ hasText: number })
      const action = (name) => row.getByRole('button', { name, exact: true }).click()
      await action('View Quotation')
      await view.getByText(number, { exact: true }).waitFor()
      await view.getByLabel('Close', { exact: true }).click()
      for (const print of [false, true]) {
        const response = page.waitForResponse(origin + '/api/quotations/pdf')
        const result = page.waitForEvent(print ? 'popup' : 'download')
        await action(print ? 'Print' : 'Export PDF')
        const pdf = await response
        assert.equal(pdf.status(), 200)
        const body = pdf.request().postDataJSON()
        assert.equal(body.quote.number, number)
        assert.equal(body.print, print)
        const output = await result
        if (print) {
          await output.waitForURL(/^blob:/, { waitUntil: 'commit' })
          await output.close()
        } else {
          assert.equal(output.suggestedFilename(), 'Quotation-' + number + '.pdf')
          assert.equal(await output.failure(), null)
        }
      }
    }
    await page.goto(origin + '/#quotation')
    await page.getByLabel('Search quotations').fill(saved.number)
    await page
      .locator('.quote-history article')
      .filter({ hasText: saved.number })
      .locator('.customer-menu-trigger')
      .click()
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await button('Unlink').click()
    await button('Save Quotation').click()
    await editor.waitFor({ state: 'hidden' })
    assert.equal((await linked()).total, 1)
    for (const [name, reference] of [
      ['Different', id],
      ['Arjun Systems', id + '9'],
      ['Arjun Systems', id],
    ]) {
      const quote = { ...newQuotation(), name, reference, items: saved.items }
      assert.equal((await post('', { quote, revision: 0 })).status, 201)
    }
    assert.equal((await linked()).total, 2)
    console.log(
      'PASS search, autofill, create from ticket, linked view/export/print, unlink, exact legacy matches and customer validation',
    )
  } finally {
    await browser.close()
  }
})
