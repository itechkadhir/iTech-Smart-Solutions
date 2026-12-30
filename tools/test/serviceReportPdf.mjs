import { readFileSync } from 'node:fs'
import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const { PDFDocument, PDFName } = createRequire(resolve('../backend/package.json'))('pdf-lib')

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const ids = ['Service request', 'Warranty', 'AMC', 'Product sales', 'Project'].map((type, i) => [
    'iTSS2026-2027/000' + i + (i < 3 ? 'SE' : i === 3 ? 'SA' : 'PR'),
    'C' + i,
    'Demo Company',
    'Demo Customer',
    '9000000000',
    'demo@example.invalid',
    'Chennai',
    'IT',
    'Normal',
    type,
    'LaserJet',
    'HP',
    'M126nw',
    'Scanner does not respond.',
    new Date(),
    'Pending',
  ])
  await admin.query(
    'INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES ?',
    [ids],
  )
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', (error) => console.error(error.message))
    page.on('response', async (res) => {
      if (!res.ok() && res.url().includes('/report')) console.log(res.status(), await res.text())
    })
    const open = () => page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const editor = page.locator('dialog.service-report')
    const card = page.getByRole('region', { name: 'Saved service report' })
    const type = editor.getByLabel('Type of service call', { exact: true })
    for (const [index, label] of [[1, 'Warranty'], [2, 'AMC'], [0, 'On-Call Service']]) {
      await page.goto(origin + '/#tickets')
      await page.getByLabel('Actions for ticket ' + ids[index][0], { exact: true }).first().click()
      await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
      await open()
      assert.equal(await type.inputValue(), label)
      assert.equal(await type.isEditable(), false)
      if (index !== 0) {
        await editor.getByText('Back to tickets').click()
        await page.getByLabel('Close history').click()
      }
    }
    console.log('PASS fixed On-Call, Warranty and AMC report types')
    await editor.locator('.call-summary summary').click()
    await editor.getByLabel('Report time').fill('11:30')
    await editor.getByLabel('WhatsApp number').fill('9000000000')
    await editor.getByLabel('Service report number').fill('iTSS127')
    await editor.getByLabel('Charges (₹)', { exact: true }).fill('3750')
    for (const label of ['SGST', 'CGST'])
      await editor
        .getByRole('group', { name: 'Service charge', exact: true })
        .getByRole('combobox', { name: label, exact: true })
        .selectOption('9')
    const status = editor.getByRole('button', { name: 'Completed', exact:true })
    await editor.locator('.call-summary summary').click()
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 750 })
      const options = editor.locator('.call-options button[aria-pressed]')
      assert.equal(await options.count(), 4)
      assert.ok(
        await options.evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
      )
      if (await status.getAttribute('aria-pressed') !== 'true') await status.click()
    }
    await editor.getByText('Save Report', { exact: true }).click()
    await editor.getByText('Report saved', { exact: true }).waitFor()
    const url = origin + '/api/tickets/' + encodeURIComponent(ids[0][0]) + '/report?editor=1'
    const { version, report } = await (await fetch(url)).json()
    const mismatch = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, report: { ...report, serviceType: 'Warranty' } }),
    })
    assert.equal(mismatch.status, 409)
    await editor.getByText('Back to tickets').click()
    await card.getByText('iTSS127', { exact: true }).waitFor()
    await card.getByText('Pending', { exact: true }).waitFor()
    assert.equal(await card.locator('time').getAttribute('datetime'), report.date)
    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(await card.evaluate(el => [el, ...el.querySelectorAll('button')]
        .every(node => node.scrollWidth <= node.clientWidth + 1)))
    }
    const file = page.waitForEvent('download')
    await card.getByRole('button', { name: 'Export PDF' }).click()
    const saved = await file
    assert.equal(saved.suggestedFilename(), 'Service-Report-iTSS127.pdf')
    assert.equal((await PDFDocument.load(readFileSync(await saved.path()))).getPageCount(), 2)
    for (const name of ['View Report', 'Print']) {
      const popup = page.waitForEvent('popup')
      await card.getByRole('button', { name }).click()
      const viewer = await popup
      await viewer.waitForURL(/^blob:/, { waitUntil: 'commit' })
      const bytes = await page.evaluate(async url =>
        Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), viewer.url())
      await viewer.close()
      const copy = await PDFDocument.load(new Uint8Array(bytes))
      assert.equal(copy.getTitle(), 'Service Report iTSS127')
      assert.equal(copy.getPageCount(), 2)
      const action = copy.catalog.lookup(PDFName.of('OpenAction'))
      if (name === 'Print') assert.equal(action.get(PDFName.of('N')).toString(), '/Print')
      else assert.equal(action, undefined)
    }
    assert.equal((await (await fetch(url)).json()).version, version)
    console.log('PASS saved report card, responsive layout, preview, export and print without writes')
    await open()
    assert.equal(await type.inputValue(), 'On-Call Service')
    await status.waitFor()
    assert.equal(await status.getAttribute('aria-pressed'), 'true')
    await editor.locator('.call-summary summary').click()
    assert.equal(await editor.getByLabel('Report time').inputValue(), '11:30')
    assert.equal(await editor.getByLabel('WhatsApp number').inputValue(), '9000000000')
    const download = async (long = false) => {
      const file = page.waitForEvent('download')
      await editor.getByText('Save PDF', { exact: true }).click()
      const bytes = readFileSync(await (await file).path())
      if (long) capturePdf('report-long', bytes)
      return PDFDocument.load(bytes)
    }
    assert.equal((await download()).getPageCount(), 2)
    await editor.getByLabel('Action taken by the service engineer').fill('Diagnostic step. '.repeat(600))
    assert.ok((await download(true)).getPageCount() > 2)
    const [[row]] = await admin.query('SELECT status FROM tickets WHERE id=?', [ids[0][0]])
    assert.equal(row.status, 'Pending')
    console.log(
      'PASS report status, time and WhatsApp persistence, mobile options, GST, PDF pagination, independent ticket status',
    )
  } finally {
    await browser.close()
  }
})
