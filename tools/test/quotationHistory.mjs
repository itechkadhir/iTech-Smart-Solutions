import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { newQuotation } from '../../frontend/src/quotation.js'

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve(url => host.team(hostPool, { pool: featurePool, port: new URL(url).port }))
  const post = (path, body) => fetch(origin + '/api/quotations' + path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  })
  const history = async (term = '', page = 1) => {
    const response = await post('/history', { term, page })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal((await history()).total, 0)
  const quote = newQuotation()
  quote.name = 'Sample'
  Object.assign(quote.items[0], { name: 'Laptop', price: '1000' })
  assert.equal((await post('', { quote, revision: 0 })).status, 201)
  assert.equal((await post('', { quote: { ...quote, id: crypto.randomUUID() }, revision: 0 })).status, 409)
  assert.equal((await post('', { quote, revision: 1 })).status, 200)
  assert.equal((await post('', { quote, revision: 1 })).status, 409)
  assert.equal((await post('', { quote: { ...quote, discount: '1200' }, revision: 2 })).status, 400)
  assert.deepEqual((await history('laptop')).rows[0].quote, quote)
  for (let i = 0; i < 10; i++) {
    const extra = { ...newQuotation(), name: 'Other customer', items: quote.items }
    assert.equal((await post('', { quote: extra, revision: 0 })).status, 201)
  }
  const firstPage = await history()
  assert.equal(firstPage.pageSize, 10)
  assert.equal(firstPage.rows.length, 10)
  const secondPage = await history('', 2)
  assert.equal(secondPage.rows.length, 1)
  assert.equal(new Set([...firstPage.rows, ...secondPage.rows].map(row => row.quote.id)).size, 11)
  assert.equal(secondPage.counts.total, 11)
  assert.equal(secondPage.counts.valid + secondPage.counts.expired, 11)
  await admin.query(`CREATE TABLE quotations (
    id INT, createdAt DATETIME, validUntil DATE, name TEXT, mobile TEXT, email TEXT, address TEXT,
    subject TEXT, reference TEXT, products JSON, totalPaise BIGINT, productSearch TEXT
  ) COMMENT='itech.quotations.v1'`)
  await admin.query("GRANT SELECT ON synthetic.quotations TO 'test_host'@'127.0.0.1'")
  await admin.query(`INSERT INTO quotations VALUES (1, NOW(), DATE_ADD(CURDATE(), INTERVAL 30 DAY), 'Older customer', '', '', '', '', '', ?, 10000, 'monitor')`,
    [JSON.stringify([{ name: 'Monitor', price: '100', quantity: 1, sgst: 9, cgst: 9, inclusive: true }])])
  const older = (await history('older')).rows[0]
  assert.equal(older.legacy, true)
  assert.equal(older.quote.items[0].name, 'Monitor')
  const remove = (id, revision) => fetch(origin + '/api/quotations/' + id, {
    method: 'DELETE', body: JSON.stringify({ revision }), headers: { 'Content-Type': 'application/json' },
  })
  assert.equal((await remove(quote.id, 1)).status, 409)
  assert.equal((await remove(quote.id, 0)).status, 400)
  await admin.query("INSERT INTO quotations SELECT 2, createdAt, validUntil, 'Second', mobile, email, address, subject, reference, products, totalPaise, productSearch FROM quotations WHERE id=1")
  assert.equal((await remove('legacy-2', 0)).status, 204)
  assert.equal((await history('Second')).total, 0)
  assert.equal((await history()).counts.total, 12)
  console.log('PASS pagination, duplicate and stale saves, stale deletion and earlier deletion')
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      page.setDefaultTimeout(6000)
      const button = name => page.getByRole('button', { name, exact: true })
      const field = name => page.getByLabel(name, { exact: true })
      const historyPage = page.locator('.quote-history')
      await page.goto(origin + '/#quotation')
      await page.getByRole('heading', { name: 'Quotation History' }).waitFor()
      await historyPage.getByText('1–10 of 12 quotations').waitFor()
      assert.equal(await historyPage.locator('.ticket-rows article').count(), 10)
      await button('Next').click()
      await historyPage.getByText('11–12 of 12 quotations').waitFor()
      assert.equal(await historyPage.locator('.ticket-rows article').count(), 2)
      await button('Previous').click()
      await historyPage.getByText('1–10 of 12 quotations').waitFor()
      assert.equal(await page.locator('dialog.quotation-editor').count(), 0)
      await button('New Quotation').click()
      const editor = page.locator('dialog.quotation-editor')
      async function checkEditor(title) {
        await editor.getByRole('heading', { name: title, exact: true }).waitFor()
        assert.equal(await editor.locator('.quote-terms, .quote-payment, .quote-notes, .quote-brand').count(), 0)
        assert.ok(await editor.evaluate(el =>
          ['.ticket-fields', '.ticket-footer', '.ticket-heading'].every(selector => {
            const part = el.querySelector(selector)
            return part.scrollWidth <= part.clientWidth + 1 && part.getBoundingClientRect().bottom <= window.innerHeight
          })))
        assert.equal(await editor.locator('.create-column').first().evaluate(el =>
          el.getBoundingClientRect().top === el.nextElementSibling.getBoundingClientRect().top), width >= 1080)
      }
      await checkEditor('New Quotation')
      await field('Brand Name').fill('Sample Brand')
      await button('Add Product').click()
      assert.equal(await field('Brand Name').last().inputValue(), '')
      await field('Brand Name').last().fill('Second Brand')
      assert.equal(await field('Brand Name').first().inputValue(), 'Sample Brand')
      assert.equal(await field('Product name').count(), 2)
      await button('Remove product 2').click()
      const customer = 'Fixture ' + width
      await field('Customer name').fill(customer)
      page.once('dialog', confirm => confirm.dismiss())
      await page.keyboard.press('Escape')
      assert.ok(await page.locator('dialog.quotation-editor').isVisible())
      assert.equal(await field('Customer name').inputValue(), customer)
      await field('Product name').fill('Custom unit')
      await field('Unit price (₹)').fill('1000')
      await field('Qty').fill('2')
      const amount = field('Amount incl. tax (₹)')
      assert.equal(await amount.inputValue(), '2360.00')
      await amount.fill('1180')
      assert.equal(await field('Unit price (₹)').inputValue(), '500.00')
      await field('Unit price (₹)').fill('200')
      assert.equal(await amount.inputValue(), '472.00')
      await amount.fill('2360')
      assert.equal(await field('Unit price (₹)').inputValue(), '1000.00')
      await field('Discount (₹)').fill('100')
      await field('Reference').fill('Reference ' + width)
      await button('Save Quotation').click()
      await page.getByText(/Quotation .* saved\./).waitFor()
      const existing = (await history(customer)).rows[0]
      const retained = { terms: 'Original terms', payment: 'Pay on delivery', notes: 'Original notes' }
      const populated = { ...existing.quote, ...retained, signer: 'Sample Signatory' }
      assert.equal((await post('', { quote: populated, revision: existing.revision })).status, 200)
      await page.reload()
      await field('Search quotations').fill(customer)
      await historyPage.getByText(customer, { exact: true }).waitFor()
      await historyPage.getByText('₹2,242.00', { exact: true }).first().waitFor()
      const action = async name => {
        await historyPage.locator('.customer-menu-trigger').click()
        assert.equal(await page.getByRole('menuitem').count(), 7)
        await page.getByRole('menuitem', { name, exact: true }).click()
      }
      for (const view of ['List view', 'Grid view']) {
        await button(view).click()
        assert.equal(await historyPage.locator('details').count(), 0)
        assert.ok(await historyPage.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await action('View Quotation')
        const detail = page.locator('.quotation-view')
        await detail.getByText('Sample Brand', { exact: true }).waitFor()
        await detail.getByText('Custom unit').waitFor()
        await detail.getByText('Amount incl. tax', { exact: true }).waitFor()
        await detail.getByText('₹2,360.00', { exact: true }).waitFor()
        await detail.getByText('₹2,242.00', { exact: true }).waitFor()
        await detail.getByText('Product details', { exact: true }).waitFor()
        await detail.getByText('Sample Signatory', { exact: true }).waitFor()
        assert.equal(await detail.getByText('Terms & notes', { exact: true }).count(), 0)
        assert.equal(await detail.locator('.quote-brand, img[alt="iTech Smart"]').count(), 0)
        for (const value of Object.values(retained)) assert.equal(await detail.getByText(value).count(), 0)
        assert.ok(await detail.locator('.history-list').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await detail.locator('summary').click()
        assert.equal(await detail.locator('.history-info').isVisible(), false)
        await detail.locator('summary').click()
        const exportFile = page.waitForEvent('download')
        await detail.getByRole('button', { name: 'Export PDF' }).click()
        assert.equal(await (await exportFile).failure(), null)
        await page.keyboard.press('Escape')
      }
      await button('List view').click()
      await action('Edit')
      await checkEditor('Edit Quotation')
      assert.equal(await field('Brand Name').inputValue(), 'Sample Brand')
      assert.equal(await field('Reference').inputValue(), 'Reference ' + width)
      assert.equal(await field('Discount (₹)').inputValue(), '100')
      assert.equal(await amount.inputValue(), '2360')
      assert.equal(await field('Unit price (₹)').inputValue(), '1000.00')
      await field('Qty').fill('3')
      const updating = page.waitForResponse(response => response.url().endsWith('/api/quotations'))
      await button('Save Quotation').click()
      const response = await updating
      assert.equal(response.status(), 200, await response.text())
      await page.getByText(/Quotation .* saved\./).waitFor()
      const saved = await history(customer)
      assert.equal(saved.total, 1)
      assert.equal(saved.rows[0].quote.items[0].quantity, '3')
      for (const [key, value] of Object.entries(retained)) assert.equal(saved.rows[0].quote[key], value)
      await field('Search quotations').fill(customer)
      await historyPage.getByText(customer, { exact: true }).waitFor()
      for (const name of ['Preview PDF', 'Print']) {
        await page.evaluate(() => {
          window.quoteURL = null
          window.open = () => ({ location: { replace(url) { window.quoteURL = url } } })
        })
        await action(name)
        await page.waitForFunction(() => window.quoteURL)
        const pdf = await page.evaluate(async () => (await fetch(window.quoteURL)).text())
        assert.ok(pdf.startsWith('%PDF'))
        assert.equal(pdf.includes('/N /Print'), name === 'Print')
      }
      const download = page.waitForEvent('download')
      await action('Export PDF')
      assert.equal(await (await download).failure(), null)
      await action('Delete')
      await button('Cancel').click()
      assert.equal((await history(customer)).total, 1)
      await action('Delete')
      await button('Delete quotation').click()
      await page.getByText('No matching quotations').waitFor()
      assert.equal((await history(customer)).total, 0)
      await field('Search quotations').fill('older')
      await historyPage.getByText('Older customer', { exact: true }).waitFor()
      await action('View Quotation')
      await page.locator('.quotation-view .quotation-amounts').getByText('₹100.00', { exact: true }).waitFor()
      assert.equal(await page.locator('.quotation-view').getByText('₹100.00', { exact: true }).count(), 2)
      await page.keyboard.press('Escape')
      if (width === 1440) {
        const earlierDownload = page.waitForEvent('download')
        await action('Export PDF')
        assert.equal(await (await earlierDownload).failure(), null)
        await action('Edit')
        await field('Reference').fill('Changed')
        await button('Save Quotation').click()
        await page.getByText(/Quotation .* saved\./).waitFor()
        const changed = await history('older')
        assert.equal(changed.total, 1)
        assert.equal(changed.rows[0].quote.reference, 'Changed')
      } else {
        await action('Delete')
        await button('Delete quotation').click()
        await page.getByText('No matching quotations').waitFor()
        assert.equal((await history()).counts.total, 11)
        assert.equal((await admin.query('SELECT reference FROM quotations'))[0][0].reference, '')
      }
      await page.close()
      console.log('PASS save, refresh, history, edit and PDF', width)
    }
  } finally {
    await browser.close()
  }
})
