import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const { PDFDocument, PDFName } = createRequire(resolve('../backend/package.json'))('pdf-lib')

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (err) => console.error(err.message))
    page.on('response', async (res) => {
      if (!res.ok() && res.url().includes('quotations')) console.log(res.status(), await res.text())
    })
    await page.goto(origin + '/#quotation')
    await page.getByText('New Quotation', { exact: true }).first().click()
    const editor = page.locator('.quotation-editor')
    const fill = (key, value) => editor.locator('.quote-' + key + ' input').fill(value)
    await fill('name', 'Example Company')
    assert.equal(await editor.locator('section.quote-terms, .quote-brand').count(), 0)
    await fill('signer', 'Sample Signatory')
    await fill('number', 'Demo-Quote-001')
    const brand = editor.getByLabel('Brand Name', { exact: true })
    await brand.fill('HP')
    await editor.getByLabel('Product name', { exact: true }).fill('Demo Printer')
    await editor.getByLabel(/Unit price/).fill('100')
    await editor.getByLabel('IGST', { exact: true }).selectOption('18')
    for (const key of ['SGST', 'CGST'])
      assert.ok(await editor.getByLabel(key, { exact: true }).isDisabled())
    for (const width of [360, 768, 1080, 1366]) {
      await page.setViewportSize({ width, height: 790 })
      assert.ok(
        await editor.locator('.ticket-fields').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        'editor overflow ' + width,
      )
    }
    await editor.getByText('Sign on Device').click()
    const pad = page.locator('.device-review .engineer-pad')
    const canvas = pad.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 30, box.y + 70)
    await page.mouse.down()
    for (const [x, y] of [
      [100, 20],
      [90, 80],
      [150, 50],
      [200, 70],
      [250, 45],
    ])
      await page.mouse.move(box.x + x, box.y + y, { steps: 5 })
    await page.mouse.up()
    await pad.getByText('Confirm signature').click()
    await pad.waitFor({ state: 'hidden' })
    const download = page.waitForEvent('download')
    await editor.getByText('Export PDF').click()
    const buffer = readFileSync(await (await download).path())
    capturePdf('quotation', buffer)
    const exported = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise
    assert.equal(exported.numPages, 2)
    assert.match(await pageText(exported, 1), /HP Demo Printer/)
    const original = await getDocument({
      data: new Uint8Array(readFileSync('../backend/quotationTerms.pdf')), verbosity: 0,
    }).promise
    async function pageText(doc, i) {
      const { items } = await (await doc.getPage(i)).getTextContent()
      return items.map(item => item.str).join(' ').replace(/\s+/g, ' ').trim()
    }
    const pages = []
    for (let i = 1; i <= original.numPages; i++) pages.push(await pageText(original, i))
    assert.equal(await pageText(exported, 2), pages.join(' '))
    assert.doesNotMatch(await pageText(exported, 1), /Payment Terms|Notes|Thank you for|Prices are in INR/)
    await original.loadingTask.destroy()
    await exported.loadingTask.destroy()
    const save = page.waitForResponse((r) => r.url().endsWith('/api/quotations'))
    await editor.getByText('Save Quotation', { exact: true }).click()
    assert.ok((await save).ok())
    await editor.waitFor({ state: 'hidden' })
    const [[row]] = await admin.query(
      "SELECT details FROM quotation_records WHERE quoteNumber='Demo-Quote-001'",
    )
    const q = typeof row.details === 'string' ? JSON.parse(row.details) : row.details
    assert.equal(q.items[0].brand, 'HP')
    const [catalog] = await admin.query("SELECT id FROM products WHERE name = 'Demo Printer'")
    assert.equal(catalog.length, 0, 'Manual quotation products must stay out of Master Data')
    assert.ok(q.signature.sealed && q.items[0].igst === 18)
    const pdf = async (quote, print = false) =>
      fetch(origin + '/api/quotations/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quote, print }),
      })
    const printed = await PDFDocument.load(await (await pdf(q, true)).arrayBuffer())
    assert.equal(printed.getPageCount(), 2)
    assert.ok(printed.catalog.get(PDFName.of('OpenAction')))
    assert.equal((await pdf({ ...q, items: [{ ...q.items[0], sgst: 9 }] })).status, 400)
    const long = {
      ...q,
      items: Array.from({ length: 22 }, () => ({ ...q.items[0], description: 'Sample '.repeat(80) })),
    }
    const expanded = await (await pdf(long)).arrayBuffer()
    capturePdf('quotation-long', expanded)
    assert.ok((await PDFDocument.load(expanded)).getPageCount() > 4)
    const legacy = {
      ...q,
      id: 'legacy-42',
      valid: '',
      signature: null,
      totalPaise: 11800,
      items: [{ ...q.items[0], igst: 0, sgst: 9, cgst: 9, id: undefined }],
    }
    assert.equal((await pdf(legacy)).status, 200)
    await page.reload()
    await page.getByLabel('Actions for quotation Demo-Quote-001', { exact: true }).first().click()
    await page.getByText('Edit', { exact: true }).filter({ visible: true }).first().click()
    await editor.getByAltText('Authorized signature').waitFor()
    assert.equal(await editor.locator('.quote-terms, .quote-payment, .quote-notes, .quote-brand').count(), 0)
    assert.equal(await brand.inputValue(), 'HP')
    await brand.fill('Canon')
    assert.equal(await editor.getByAltText('Authorized signature').count(), 0)
    const preview = page.waitForResponse((r) => r.url().endsWith('/api/quotations/pdf'))
    await editor.getByText('Preview PDF', { exact: true }).click()
    const response = await preview
    assert.ok(response.ok())
    const previewQuote = response.request().postDataJSON().quote
    assert.equal(previewQuote.items[0].brand, 'Canon')
    for (const key of ['terms', 'payment', 'notes']) assert.equal(previewQuote[key], q[key])
    console.log(
      'PASS quotation editor, IGST, device signing and seal, export, print action, validation, long/legacy quotes, reopen, signature reset and preview',
    )
  } finally {
    await browser.close()
  }
})
