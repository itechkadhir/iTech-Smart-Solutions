import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { earlierDraft, newItem, newQuotation, quoteTotals } from '../../frontend/src/quotation.js'
import { pricingVersion } from '../../shared/quotationPricing.mjs'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const post = async (path, body, expected = 200) => {
    const res = await fetch(origin + '/api/quotations' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(res.status, expected, res.status === expected ? '' : await res.text())
    return res
  }
  async function saved(number) {
    const res = await post('/history', { includeCounts: false })
    const rows = (await res.json()).rows.filter(row => row.quote.number === number)
    assert.equal(rows.length, 1)
    return rows[0].legacy ? earlierDraft(rows[0].quote) : rows[0].quote
  }
  async function pdf(quote, grand, print = false) {
    const bytes = Buffer.from(await (await post('/pdf', { quote, print })).arrayBuffer())
    assert.equal(bytes.includes('/N /Print'), print)
    const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
    try {
      const page = await (await task.promise).getPage(1)
      const text = (await page.getTextContent()).items.map(item => item.str).join(' ').replace(/\s+/g, ' ')
      assert.equal(text.match(/Grand Total\s*₹?\s*([\d,.]+)/)?.[1], grand)
      return text
    } finally {
      await task.destroy()
    }
  }

  // Both historical formats use the same inputs. One has a previously issued override.
  const items = ['Printer', 'Scanner'].map(name => ({ ...newItem(), name, price: '100.03' }))
  const old = { ...newQuotation(), name: 'Historical', number: 'Q-OLD', items }
  delete old.pricingVersion
  await admin.execute('INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (?,?,?,?)',
    [old.id, old.number, JSON.stringify(old), old.number])
  await admin.query("CREATE TABLE quotations (" +
    'id INT PRIMARY KEY, createdAt DATETIME, validUntil DATE, name TEXT, mobile TEXT, email TEXT, address TEXT, ' +
    "subject TEXT, reference TEXT, products JSON, totalPaise BIGINT, productSearch TEXT) COMMENT='itech.quotations.v1'")
  await admin.query("GRANT SELECT ON synthetic.quotations TO 'test_host'@'127.0.0.1'")
  await admin.execute("INSERT INTO quotations VALUES (1,NOW(),DATE_ADD(CURDATE(),INTERVAL 30 DAY),'Legacy','','','','','',?,23607,'printer')",
    [JSON.stringify(items.map(({ name, price, sgst, cgst }) => ({ name, price, sgst, cgst, quantity: 1 })))])
  const original = (await admin.query('SELECT * FROM quotations'))[0]

  // Version 2 used per-line GST but rounded cumulative taxable shares.
  const issued = { ...newQuotation(), name: 'Issued', number: 'Q-V2', pricingVersion: 2, discount: '0.17',
    items: [0, 9, 0].map((rate, i) => ({ ...newItem(), name: 'Item ' + i, price: '100', sgst: rate, cgst: rate })) }
  await admin.execute('INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (?,?,?,?)',
    [issued.id, issued.number, JSON.stringify(issued), issued.number])
  await pdf({ ...issued, pricingVersion }, '317.83')
  await pdf({ ...issued, id: crypto.randomUUID() }, '317.81')

  // An older client may omit the version. A fresh UUID still uses corrected totals.
  const fresh = { ...old, id: crypto.randomUUID(), number: 'Q-UNSAVED' }
  await pdf(fresh, '236.06')
  await pdf({ ...fresh, pricingVersion: 1, totalPaise: 1 }, '236.06')
  await post('/pdf', { quote: { ...fresh, discount: '200.07' } }, 400)

  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#quotation')
    const editor = page.locator('.quotation-editor')
    const field = name => editor.getByLabel(name, { exact: true })
    const summary = async value => assert.equal(await editor.locator('.quote-summary strong').last().innerText(), '₹' + value)
    const row = number => page.locator('.quote-history article').filter({ hasText: number })
    async function edit(number, value) {
      await row(number).getByText('₹' + value, { exact: true }).waitFor()
      await row(number).locator('.customer-menu-trigger').click()
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
      await summary(value)
    }
    async function save() {
      const saving = page.waitForResponse(r => r.url().endsWith('/api/quotations') && r.request().method() === 'POST')
      await editor.getByRole('button', { name: 'Save Quotation' }).click()
      const res = await saving
      assert.ok(res.ok(), await res.text())
      await editor.waitFor({ state: 'hidden' })
    }

    for (const [number, expected] of [['Q-OLD', '236.08'], ['#1', '236.07']]) {
      const historical = await saved(number)
      await pdf(historical, expected)
      await pdf({ ...historical, pricingVersion: 2, totalPaise: 1 }, expected)
      await edit(number, expected)
      const discount = field('Discount (₹)')
      await discount.fill('10')
      await summary('224.26')
      await discount.fill('')
      await summary(expected)
      await field('Subject').fill('Text only')
      await save()
      const after = await saved(number)
      assert.equal(after.subject, 'Text only')
      assert.equal(quoteTotals(after).total, '₹' + expected)
      await pdf(after, expected, true)
    }
    assert.deepEqual((await admin.query('SELECT * FROM quotations'))[0], original)
    console.log('PASS original quotation totals in history, preview, reverted edits, text-only saves and print')

    await edit(issued.number, '317.83')
    await field('Discount (₹)').fill('0.16')
    await summary('317.82')
    await field('Discount (₹)').fill('0.17')
    await summary('317.83')
    await field('Subject').fill('Original prices')
    await save()
    const retained = await saved(issued.number)
    assert.equal(retained.pricingVersion, 2)
    await pdf(retained, '317.83', true)
    await edit(issued.number, '317.83')
    await field('Discount (₹)').fill('0.18')
    await summary('317.80')
    await save()
    const repriced = await saved(issued.number)
    assert.equal(repriced.pricingVersion, pricingVersion)
    await pdf(repriced, '317.80')
    await edit(issued.number, '317.80')
    await field('Discount (₹)').fill('0.17')
    await summary('317.81')
    await save()
    await pdf(await saved(issued.number), '317.81', true)
    console.log('PASS version 2 text saves, reprints and discount edits switch policies only on a financial change')

    await edit('Q-OLD', '236.08')
    await field('Discount (₹)').fill('10')
    await save()
    const changed = await saved('Q-OLD')
    assert.equal(changed.pricingVersion, pricingVersion)
    await pdf(changed, '224.26')

    await page.getByRole('button', { name: 'New Quotation', exact: true }).click()
    await field('Quotation no.').fill('Q-NEW')
    await field('Customer name').fill('Current')
    await editor.getByRole('button', { name: 'Add Product' }).click()
    for (const [index, item] of items.entries()) {
      await field('Product name').nth(index).fill(item.name)
      await field('Unit price (₹)').nth(index).fill(item.price)
      assert.equal(await field('Amount incl. tax (₹)').nth(index).inputValue(), '118.03')
    }
    await summary('236.06')
    await save()
    await page.reload()
    await row('Q-NEW').getByText('₹236.06', { exact: true }).waitFor()
    await row('Q-NEW').locator('.customer-menu-trigger').click()
    await page.getByRole('menuitem', { name: 'View Quotation', exact: true }).click()
    const view = page.locator('.quotation-view')
    await view.locator('.quotation-amounts').getByText('₹236.06', { exact: true }).waitFor()
    assert.equal(await view.getByText('₹118.03', { exact: true }).count(), 2)
    await view.getByLabel('Close', { exact: true }).click()
    const current = await saved('Q-NEW')
    assert.equal(current.pricingVersion, pricingVersion)
    await pdf({ ...current, pricingVersion: 1, totalPaise: 1 }, '236.06')
    const text = await pdf(current, '236.06')
    assert.equal(text.match(/118\.03/g)?.length, 2)
    assert.equal(text.match(/18\.00/g)?.length, 2)
    assert.equal(await pdf(current, '236.06', true), text)
    console.log('PASS matching product amounts, split GST, discounts, new quotes, financial revisions and PDF totals')

    await edit('Q-NEW', '236.06')
    await editor.getByRole('button', { name: 'Add Product' }).click()
    await field('Product name').last().fill('Service')
    await field('IGST').last().selectOption('18')
    await field('Qty').last().fill('3')
    await field('Amount incl. tax (₹)').last().fill('100.03')
    assert.equal(await field('Unit price (₹)').last().inputValue(), '28.26')
    await summary('336.09')
    await save()
    const mixed = await saved('Q-NEW')
    assert.equal(mixed.items[2].inclusiveAmount, '100.03')
    assert.equal(mixed.items[2].price, '28.26')
    assert.match(await pdf(mixed, '336.09'), /IGST \(18%\)\s*₹?\s*15\.26/)
    console.log('PASS reverse GST with indivisible quantity and mixed rates across save and export')
  } finally {
    await browser.close()
  }
})
