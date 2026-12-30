import assert from 'node:assert/strict'
import { migrateQuotationLinks } from '../../backend/quotationLinkMigration.js'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { capturePdf, stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const id = 'iTSS2026-2027/0003PR'
  await admin.execute(`INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,
    requestType,product,brand,model,issue,date,status) VALUES
    (?, 'C1','Apex Systems Pvt. Ltd.','Arun Kumar','9876543210','test@example.invalid',
    '24, Lake Road, Velachery, Chennai 600042','IT','Normal','Project','','','','CCTV Installation',NOW(),'Pending')`, [id])
  for (const [number, customer] of [['QT-0025','C1'], ['QT-OTHER','C2']]) {
    const quote = { number, response: 'Accepted', ticketId: id, ticketCustomer: customer, name: 'Apex Systems Pvt. Ltd.',
      items: [{ name: '4 MP Dome Camera', id: 'camera', hsn: '8525', quantity: '10', price: '3500' }] }
    await admin.execute("INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES (UUID(),?,?,'')",
      [number, JSON.stringify(quote)])
  }
  await migrateQuotationLinks(admin)
  await admin.execute(`INSERT INTO service_reports (ticketId,details)
    SELECT ?, JSON_OBJECT('acceptedQuote', JSON_OBJECT('id',id,'number',quoteNumber))
    FROM quotation_records WHERE quoteNumber='QT-0025'`, [id])
  const path = origin + '/api/tickets/' + encodeURIComponent(id) + '/challan'
  const read = () => fetch(path).then(r => r.json())
  const pdf = async state => {
    const res = await fetch(path + '/pdf?key=' + state.challan.key + '&revision=' + state.revision)
    assert.equal(res.status, 200)
    return Buffer.from(await res.arrayBuffer())
  }
  async function verifyChallan(state, quantities, signatures) {
    const task = getDocument({ data: new Uint8Array(await pdf(state)), verbosity: 0 })
    try {
      const document = await task.promise
      assert.equal(document.numPages, 2, 'Short handover and signatures should fit before the single terms page')
      const pageText = async number => {
        const page = await document.getPage(number)
        const content = await page.getTextContent()
        return content.items.map(item => item.str).join(' ').replace(/\s+/g, ' ')
      }
      const body = await pageText(1)
      assert.match(body, /DELIVERY CHALLAN/)
      assert.match(body, /Project\s*:/)
      assert.match(body, /CCTV Installation/)
      assert.match(body, /Receiver’s Name/)
      assert.match(body, /Receiver’s Signature/)
      assert.match(body, /Delivery Person’s Signature & Seal/)
      assert.equal(body.match(/Signed at\s*:/g)?.length ?? 0, signatures)
      const labels = ['Ordered', 'Previously delivered', 'Delivered today', 'Remaining']
      assert.ok(body.includes(labels.map((label, i) => label + ': ' + quantities[i]).join(' ')), body)
      assert.ok(body.includes('(Refer to the Delivery Terms and Conditions on the following page.)'))
      assert.equal(body.match(/ IST/g)?.length ?? 0, signatures)
      const terms = await pageText(2)
      assert.match(terms, /1\.\s*Product Verification/)
      assert.match(terms, /15\.\s*Acceptance/)
    } finally {
      await task.destroy()
    }
  }
  async function write(state, command, status = 200) {
    const res = await fetch(path + (state.challan.key ? '?key=' + state.challan.key : ''), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...command, revision: state.revision }),
    })
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    return result
  }
  const signature = role => ({ action: 'sign', role, sealed: true, strokes: [[[10,10],[140,95]]], consent: true })
  const draft = (state, quantity, status) => {
    const quote = state.quotes[0]
    return write(state, { action: 'save', details: { ...state.challan, quoteId: quote.id, quoteVersion: quote.version,
      date: '2026-12-21', time: '15:00', person: 'Ravi Kumar', transport: 'Company vehicle', condition: 'Good',
      items: [{ ...quote.items[0], quantity }] } }, status)
  }
  const before = await read()
  assert.deepEqual(before.quotes.map(q => q.number), ['QT-0025'])
  const a = await draft(before, '4')
  await verifyChallan(a, [10, 0, 4, 6], 0)
  await draft(before, '4', 409)
  const first = await write(a, signature('receiver'))
  await verifyChallan(first, [10, 0, 4, 6], 1)
  const signed = await write(first, signature('delivery'))
  const original = await pdf(signed)
  capturePdf('challan-project', original)
  await write(signed, { action: 'clear', role: 'delivery' }, 409)
  const b = await draft(await read(), '2')
  await write(await write(b, signature('delivery')), signature('receiver'))
  const current = await read()
  assert.equal(current.progress[0].delivered, 6)
  await draft(current, '5', 409)
  console.log('PASS customer isolation, two signed deliveries, stale writes, immutable PDF and quantity limits')
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.log(error.message) })
    const shot = async name => {
      if (process.env.DC_SCREEN) await page.screenshot({ path: process.env.DC_SCREEN + name + '.png' })
    }
    const editor = page.locator('dialog.dc-editor')
    const history = page.locator('dialog.dc-directory')
    const button = (root, name) => root.getByRole('button', { name, exact: true })
    async function sizes(root) {
      for (const [width, height] of [[360,740],[320,568],[568,320],[768,1024],[1280,720],[1536,1024]]) {
        await page.setViewportSize({ width, height })
        const overflow = await root.evaluate(el => [el,...el.querySelectorAll('.dc-body,.dc-footer,.dc-box,.dc-signatures,.dc-tools,.dc-fields,.dc-line,.dc-serial,.dc-summary,.dc-records,article,.record-tools')].filter(e =>
          e.scrollWidth > e.clientWidth + 1).map(e => [e.className,e.scrollWidth,e.clientWidth]))
        assert.deepEqual(overflow, [], 'Overflow at ' + width + ': ' + JSON.stringify(overflow))
        if (root === history) {
          const fits = await root.evaluate(el => {
            const box = selector => el.querySelector(selector).getBoundingClientRect()
            const input = box('.dc-search input')
            const search = box('.dc-search')
            return input.top >= search.top && input.bottom <= search.bottom &&
              input.left >= box('.dc-search svg').right && input.right <= search.right &&
              search.bottom <= box('.dc-records').top
          })
          assert.ok(fits, 'Search must fit inside its border and above the table at ' + width)
        }
      }
    }
    await page.goto(origin + '/#tickets')
    await chooseTicketAction(page, id, 'View Tickets')
    const cards = page.getByRole('region', { name: 'Saved delivery challan', exact: true })
    const card = number => cards.filter({ hasText: number })
    const exported = async number => {
      const download = page.waitForEvent('download')
      await button(card(number), 'Export PDF').click()
      return readFile(await (await download).path())
    }
    await card(signed.challan.number).getByText('Signed', { exact: true }).waitFor()
    assert.equal(await cards.count(), 2)
    assert.deepEqual(await exported(signed.challan.number), original)
    for (const label of ['View Challan', 'Print']) {
      const popup = page.waitForEvent('popup')
      await button(card(signed.challan.number), label).click()
      const viewer = await popup
      await viewer.waitForURL(/^blob:/, { waitUntil: 'commit' })
      const bytes = await page.evaluate(async url =>
        Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), viewer.url())
      await viewer.close()
      if (label === 'View Challan') assert.deepEqual(Buffer.from(bytes), original)
      const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
      try {
        const doc = await task.promise
        assert.equal(doc.numPages, 2)
        const action = await doc.getOpenAction()
        assert.equal(action?.get('action'), label === 'Print' ? 'Print' : undefined)
      } finally {
        await task.destroy()
      }
    }
    console.log('PASS saved project challan preview, export and print action')
    await button(page, 'Delivery Challan').click()
    await history.getByText('6 of 10 delivered').waitFor()
    await button(history, 'New Delivery Challan').click()
    await button(editor, 'Search linked quotations').click()
    await editor.getByLabel('Quotation search').fill('0025')
    await button(editor, 'QT-0025').click()
    await editor.getByLabel('Delivery date').fill('2026-12-28')
    await editor.getByLabel('Deliver now').fill('2')
    await editor.getByLabel('Delivery person', { exact: true }).fill('Ravi Kumar')
    assert.equal(await editor.getByLabel('HSN').inputValue(), '8525')
    await editor.getByLabel('Order reference').fill('PO-1042')
    await editor.getByLabel('Vehicle number').fill('TN 09 AB 2451')
    await editor.getByLabel('Serial numbers').fill('CAM-007, CAM-008')
    await editor.getByLabel('Remarks').fill('Delivered at site')
    assert.equal(await editor.getByLabel('Delivery type').inputValue(), 'Partial delivery')
    await button(editor, 'Save challan').click()
    await editor.getByText('Saved', { exact: true }).waitFor()
    await shot('form')
    await sizes(editor)
    await button(editor, 'History').click()
    await history.locator('article [data-status="Draft"]').waitFor()
    await history.getByText('4 remaining').waitFor()
    await shot('history')
    await sizes(history)
    const search = history.getByRole('searchbox')
    await search.fill('CAM-008')
    assert.equal(await history.locator('article').count(), 1)
    await search.clear()
    await history.locator('.record-filter').click()
    await history.getByLabel('Signed', { exact: true }).check()
    assert.equal(await history.locator('article').count(), 2)
    await history.getByText('Reset filters').click()
    await page.keyboard.press('Escape')
    await history.getByLabel('Sort By', { exact: true }).selectOption('oldest')
    await button(history, 'Grid view').click()
    await sizes(history)
    await page.setViewportSize({ width: 360, height: 740 })
    const signedRow = history.locator('article').filter({ hasText: 'Signed' }).first()
    await signedRow.locator('.dc-more').click()
    const menu = signedRow.locator('.dc-menu')
    await menu.waitFor()
    await page.waitForFunction(() => document.querySelector('.dc-menu:popover-open')?.style.left)
    assert.ok(await menu.evaluate(el => {
      const m = el.getBoundingClientRect()
      const d = el.closest('dialog').getBoundingClientRect()
      return m.top >= d.top && m.bottom <= d.bottom && m.left >= d.left && m.right <= d.right
    }))
    assert.equal(await button(menu, 'Edit challan').count(), 0)
    await button(menu, 'View challan').click()
    await editor.getByText('Signed', { exact: true }).waitFor()
    assert.equal(await button(editor, 'Save challan').count(), 0)
    await button(editor, 'History').click()
    await page.setViewportSize({ width: 1536, height: 1024 })
    const row = history.locator('article').filter({ hasText: 'Draft' })
    await row.locator('.dc-more').click()
    await button(row, 'Edit challan').click()
    await editor.getByLabel('Add seal').check()
    for (const role of ['delivery', 'receiver']) {
      await button(editor, 'Sign on Device').last().click()
      const pad = page.locator('.device-review .engineer-pad')
      if (role === 'delivery') assert.ok(await pad.getByLabel(/Add company seal/).isChecked())
      await pad.getByRole('checkbox').last().check()
      const canvas = pad.locator('canvas')
      await canvas.scrollIntoViewIfNeeded()
      const rect = await canvas.boundingBox()
      await page.mouse.move(rect.x + 20, rect.y + 30)
      await page.mouse.down()
      await page.mouse.move(rect.x + 155, rect.y + 80, { steps: 12 })
      await page.mouse.up()
      await button(pad, 'Confirm signature').click()
      await pad.waitFor({ state: 'hidden' })
    }
    await editor.getByText('Signed',{exact:true}).waitFor()
    const third = (await read()).rows[0]
    assert.equal(third.total, 700000)
    const detail = await (await fetch(path + '?key=' + third.key)).json()
    assert.ok(detail.challan.deliveryInk.sealed)
    await verifyChallan(detail, [10, 6, 2, 2], 2)
    await editor.getByLabel('Close', { exact: true }).click()
    await card(third.number).getByText('Signed', { exact: true }).waitFor()
    assert.equal(await cards.count(), 3)
    assert.deepEqual(await exported(third.number), await pdf(detail))
    assert.deepEqual(await exported(signed.challan.number), original)
    console.log('PASS all saved project challans refresh inside the ticket and export their own original PDFs')
    assert.deepEqual(errors, [])
    console.log('PASS history, editing, search, filters, grid, responsive layouts, device signatures, seal and project PDF')
  } finally {
    await browser.close()
  }
  const pending = await write(await draft(await read(), '2'), signature('receiver'))
  const other = await write(await draft(await read(), '2'), signature('receiver'))
  const last = await write(other, signature('delivery'))
  assert.equal(last.challan.deliveryType, 'Full delivery')
  await verifyChallan(last, [10, 8, 2, 0], 2)
  await write(pending, signature('delivery'), 409)
  assert.equal((await read()).progress[0].delivered, 10)
  assert.deepEqual(await pdf(signed), original)
  assert.equal((await admin.query('SELECT status FROM tickets'))[0][0].status, 'Pending')
  console.log('PASS competing drafts, full delivery, historical bytes and independent ticket status')
  const state = await read()
  const manual = { ...state.challan, date: '2026-12-28', time: '10:30', transport: 'Courier',
    person: 'Ravi', condition: 'Good', items: [
      { brand: 'D-Link', description: 'Cat6 box', ordered: '2', quantity: '1', rate: '123.50', hsn: '', serial: '' },
    ] }
  await write(state, { action: 'save', details: { ...manual,
    items: [{ ...manual.items[0], description: '4 MP Dome Camera' }] } }, 400)
  const manualDraft = await write(state, { action: 'save', details: manual })
  manual.items[0].ordered = '3'
  const edited = await write(manualDraft, { action: 'save', details: manual })
  const partial = await write(edited, signature('receiver'))
  const cleared = await write(partial, { action: 'clear', role: 'receiver' })
  assert.equal((await read()).progress.length, 1)
  const completed = await write(await write(cleared, signature('delivery')), signature('receiver'))
  assert.equal(completed.challan.total, 12350)
  const cable = (await read()).progress.find(p => p.description === 'Cat6 box')
  assert.equal(cable.brand, 'D-Link')
  assert.equal(cable.delivered, 1)
  assert.equal(cable.ordered, 3)
  await write(completed, { action: 'save', details: manual }, 409)
  manual.items.push({ ...manual.items[0], description: 'Mounting kit', ordered: '5', quantity: '2' })
  const multi = await write(await read(), { action: 'save', details: manual })
  await verifyChallan(multi, [8, 1, 3, 4], 0)
  console.log('PASS Project PDF draft, one signature, both signatures, full and multi-product quantities and terms')
  console.log('PASS manual products, draft corrections, clearing one signature and signed-only progress')
})
