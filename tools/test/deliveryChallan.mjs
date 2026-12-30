import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { migrateQuotationLinks } from '../../backend/quotationLinkMigration.js'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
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
  const path = (i) => origin + '/api/tickets/' + encodeURIComponent(ids[i][0]) + '/challan'
  for (let i = 0; i < ids.length; i++) assert.equal((await fetch(path(i))).status, 200)
  assert.deepEqual((await (await fetch(path(4))).json()).rows, [])
  assert.equal(
    (await admin.query('SELECT COUNT(*) AS count FROM delivery_challan_sequences'))[0][0].count,
    0,
  )
  const quote = {
    reference: ids[3][0],
    name: 'Demo Company',
    number: 'Q-0001', response: 'Accepted', deliveryAcceptedNumber: 'Q-0001',
    items: [{ name: 'Printer', description: 'Colour', quantity: '3', price: '125.25' }],
  }
  await admin.query(
    "INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (UUID(),'Q-0001',?,'')",
    [JSON.stringify(quote)],
  )
  await migrateQuotationLinks(admin)
  const receipt = {
    ticketId: ids[0][0],
    customer: { key: 'C0' },
    number: 'PRN-1',
    items: [
      {
        description: 'HP Printer',
        serial: '852963741',
        problem: 'Scanner error',
        condition: 'Scratch',
        accessories: 'Power cable',
      },
    ],
  }
  await admin.query(
    "INSERT INTO product_receipts (ticketId,receiptNo,details,revision) VALUES (?,'PRN-1',?,UUID())",
    [ids[0][0], JSON.stringify(receipt)],
  )
  await admin.query('INSERT INTO service_reports (ticketId,details) VALUES (?,?)', [
    ids[0][0],
    JSON.stringify({ action: 'Repaired scanner' }),
  ])
  for (const n of [0, 3]) {
    const state = () => fetch(path(n)).then((res) => res.json())
    const write = (revision, data) =>
      fetch(path(n), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, ...data }),
      })
    const before = await state()
    assert.ok(!before.challan.number)
    if (n) assert.equal(before.challan.quotation, 'Q-0001')
    else assert.equal(before.challan.receipt, 'PRN-1')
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
        if (!res.ok() && res.url().includes('/challan')) console.log(res.status(), await res.text())
      })
      await page.goto(origin + '/#tickets')
      await page
        .getByLabel('Actions for ticket ' + ids[n][0], { exact: true })
        .first()
        .click()
      await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
      const open = () => page.getByRole('button', { name: 'Delivery Challan', exact: true }).click()
      const card = page.getByRole('region', { name: 'Saved delivery challan', exact: true })
      const action = name => card.getByRole('button', { name, exact: true }).click()
      const exportPdf = async () => {
        const download = page.waitForEvent('download')
        await action('Export PDF')
        return readFile(await (await download).path())
      }
      assert.equal(await card.count(), 0)
      await open()
      const editor = page.locator('.delivery-challan')
      await editor.getByLabel('Mode of transport').fill('Two Wheeler')
      await editor.getByLabel('Delivery person’s name').fill('Demo Person')
      await editor.getByLabel('Delivery person’s contact number').fill('9000000001')
      await editor.getByLabel('Discrepancies').fill('None')
      await editor.getByLabel('Serial number').fill('852963741')
      if (n) await editor.getByLabel('Physical condition').fill('New')
      else {
        assert.equal(await editor.getByLabel('Work completed').inputValue(), 'Repaired scanner')
        await editor.getByLabel('Condition at handover').fill('Working')
        await editor.getByLabel('Payment status').fill('Paid')
      }
      await editor.getByText('Save challan').click()
      await editor.getByText('Saved', { exact: true }).waitFor()
      const saved = await state()
      assert.ok(saved.challan.number.endsWith(n ? '/DC-0002' : '/DC-0001'))
      if (n) assert.equal(saved.challan.total, 37575)
      assert.equal((await write(before.revision, { action: 'save' })).status, 409)
      await editor.getByLabel('Close', { exact: true }).click()
      await card.getByText(saved.challan.number, { exact: true }).waitFor()
      await card.getByText('Pending', { exact: true }).waitFor()
      assert.equal(await card.locator('time').getAttribute('datetime'), saved.challan.date)
      assert.equal((await PDFDocument.load(await exportPdf())).getPageCount(), 2)
      await open()
      await editor.getByLabel('Serial number').waitFor()
      assert.equal(await editor.getByLabel('Serial number').inputValue(), '852963741')
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 750 })
        assert.ok(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      }
      for (let i = 0; i < 2; i++) {
        await editor.getByText('Sign on Device').first().click()
        const pad = page.locator('.device-review .engineer-pad')
        for (const box of await pad.getByRole('checkbox').all()) await box.check()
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
        ]) {
          await page.mouse.move(box.x + x, box.y + y, { steps: 5 })
        }
        await page.mouse.up()
        await pad.getByText('Confirm signature').click()
        await pad.waitFor({ state: 'hidden' })
      }
      const final = await state()
      assert.ok(final.challan.deliveryInk.sealed && final.challan.receiverInk)
      assert.equal((await write(final.revision, { action: 'clear', role: 'receiver' })).status, 409)
      const pdf = Buffer.from(
        await (await fetch(path(n) + '/pdf?revision=' + final.revision)).arrayBuffer(),
      )
      capturePdf(n === 0 ? 'challan-service' : 'challan-sales', pdf)
      assert.equal((await PDFDocument.load(pdf)).getPageCount(), 2)
      const download = await fetch(path(n) + '/pdf?download=1&revision=' + final.revision)
      assert.match(download.headers.get('content-disposition'), /^attachment/)
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf)
      await editor.getByLabel('Close', { exact: true }).click()
      await card.getByText('Signed', { exact: true }).waitFor()
      for (const width of [320, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 })
        assert.ok(await card.evaluate(el => [el, ...el.querySelectorAll('button')]
          .every(node => node.scrollWidth <= node.clientWidth + 1)))
      }
      assert.deepEqual(await exportPdf(), pdf)
      for (const name of ['View Challan', 'Print']) {
        const popup = page.waitForEvent('popup')
        await action(name)
        const viewer = await popup
        await viewer.waitForURL(/^blob:/, { waitUntil: 'commit' })
        const bytes = Buffer.from(await page.evaluate(async url =>
          Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), viewer.url()))
        await viewer.close()
        if (name === 'View Challan') assert.deepEqual(bytes, pdf)
        else {
          const copy = await PDFDocument.load(bytes)
          assert.equal(copy.getPageCount(), 2)
          assert.equal(copy.catalog.lookup(PDFName.of('OpenAction')).get(PDFName.of('N')).toString(), '/Print')
        }
      }
      assert.equal((await state()).revision, final.revision)
      console.log(
        'PASS',
        n ? 'New Product' : 'After Service',
        'initial data, save, locking, reopening, dual signatures, seal, saved card, preview, export and print',
      )
    } finally {
      await browser.close()
    }
  }
  const { challan, revision } = await (await fetch(path(1))).json()
  const details = {
    ...challan,
    date: '2026-12-28',
    time: '09:30',
    person: 'Demo',
    phone: '9000000001',
    transport: 'Car',
    condition: 'Working',
    discrepancies: 'None',
    payment: 'Warranty',
    work: 'Checked unit. '.repeat(240),
    items: Array.from({ length: 10 }, (_, i) => ({
      ...challan.items[0],
      serial: 'SN' + i,
      description: 'Device '.repeat(32),
    })),
  }
  const saved = await fetch(path(1), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, action: 'save', details }),
  })
  assert.equal(saved.status, 200)
  const next = await saved.json()
  const pdf = await fetch(path(1) + '/pdf?revision=' + next.revision)
  assert.equal(pdf.status, 200)
  const expanded = await pdf.arrayBuffer()
  capturePdf('challan-long', expanded)
  assert.ok((await PDFDocument.load(expanded)).getPageCount() > 2)
  console.log('PASS draft numbering and long multi-product warranty document')
})
