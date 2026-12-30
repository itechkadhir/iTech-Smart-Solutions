import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
const { PDFDocument, PDFName } = createRequire(resolve('../backend/package.json'))('pdf-lib')

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const sent = []
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.sendReceipt = async (receipt, pdf) => sent.push({ receipt, pdf })
    return app
  })
  const ids = ['Service request', 'Warranty', 'AMC', 'Product sales', 'Project'].map((type, i) =>
    ['iTSS2026-2027/000' + i + (i < 3 ? 'SE' : i === 3 ? 'SA' : 'PR'), 'C' + i, 'Demo Company',
      'Demo Customer', '9000000000', 'demo@example.invalid', 'Chennai', 'IT', 'Normal', type,
      'LaserJet', 'HP', 'M126nw', 'Scanner does not respond.', new Date(), 'Pending'])
  await admin.query('INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES ?', [ids])
  const path = i => origin + '/api/tickets/' + encodeURIComponent(ids[i][0]) + '/receipt'
  for (let i = 0; i < ids.length; i++) assert.equal((await fetch(path(i))).status, i < 3 ? 200 : 409)
  const state = () => fetch(path(0)).then(res => res.json())
  const write = (revision, data, email = false) => fetch(path(0) + (email ? '/email' : ''), {
    method: email ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, ...data }),
  })
  const before = await state()
  assert.ok(!before.receipt.number)
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => console.error(error.message))
    page.on('response', async res => {
      if (!res.ok() && res.url().includes('/receipt')) console.log(res.status(), await res.text())
    })
    await page.goto(origin + '/#tickets')
    await page.getByLabel('Actions for ticket ' + ids[0][0], { exact: true }).first().click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    const open = () => page.getByRole('button', { name: 'Product Receipt', exact: true }).click()
    const card = page.getByRole('region', { name: 'Saved product receipt' })
    assert.equal(await card.count(), 0)
    await open()
    const editor = page.locator('.product-receipt')
    await editor.getByLabel('Service engineer name').fill('Demo Engineer')
    assert.equal(await editor.getByLabel('Brand Name').inputValue(), 'HP')
    await editor.getByLabel('Brand Name').fill('Sample HP')
    await editor.getByLabel('Serial number').fill('852963741')
    await editor.getByLabel('Accessories received').fill('Power cable')
    await editor.getByLabel('Physical condition').fill('Top scanner cover latch is damaged.')
    await editor.getByText('Save receipt').click()
    await editor.getByText('Saved', { exact: true }).waitFor()
    const saved = await state()
    assert.match(saved.receipt.number, /^PRN-\d{4}-\d{4}\/0001$/)
    assert.equal((await write(before.revision, { action: 'save' })).status, 409)
    await editor.getByLabel('Close', { exact: true }).click()
    await card.getByText(saved.receipt.number, { exact: true }).waitFor()
    await card.getByText('Pending', { exact: true }).waitFor()
    await open()
    await editor.getByLabel('Serial number').waitFor()
    assert.equal(await editor.getByLabel('Brand Name').inputValue(), 'Sample HP')
    assert.equal(await editor.getByLabel('Serial number').inputValue(), '852963741')
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 750 })
      assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    for (let i = 0; i < 2; i++) {
      assert.equal((await write((await state()).revision, {}, true)).status, 409)
      await editor.getByText('Sign on Device').first().click()
      const pad = page.locator('.device-review .engineer-pad')
      for (const box of await pad.getByRole('checkbox').all()) await box.check()
      const canvas = pad.locator('canvas')
      await canvas.scrollIntoViewIfNeeded()
      const box = await canvas.boundingBox()
      await page.mouse.move(box.x + 30, box.y + 70)
      await page.mouse.down()
      for (const [x, y] of [[100,20],[90,80],[150,50],[200,70],[250,45]]) {
        await page.mouse.move(box.x + x, box.y + y, { steps: 5 })
      }
      await page.mouse.up()
      await pad.getByText('Confirm signature').click()
      await pad.waitFor({ state: 'hidden' })
      assert.equal(sent.length, i)
    }
    const final = await state()
    assert.ok(final.receipt.engineerInk.sealed && final.receipt.customerInk)
    assert.equal((await write(final.revision, { action: 'clear', role: 'customer' })).status, 409)
    const pdf = Buffer.from(await (await fetch(path(0) + '/pdf?revision=' + final.revision)).arrayBuffer())
    capturePdf('receipt-service', pdf)
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 2)
    assert.ok(final.emailedAt && final.delivery.automatic)
    assert.equal(await editor.getByText('Send email',{exact:true}).count(),0)
    await editor.getByText('Done',{exact:true}).click()
    await card.getByText('Signed', { exact: true }).waitFor()
    const download = page.waitForEvent('download')
    await card.getByRole('button', { name: 'Export PDF' }).click()
    const file = await download
    assert.deepEqual(await readFile(await file.path()), pdf)
    for (const name of ['View Receipt', 'Print']) {
      const popup = page.waitForEvent('popup')
      await card.getByRole('button', { name }).click()
      const viewer = await popup
      await viewer.waitForURL(/^blob:/, { waitUntil: 'commit' })
      const bytes = Buffer.from(await page.evaluate(async url =>
        Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), viewer.url()))
      await viewer.close()
      if (name === 'View Receipt') assert.deepEqual(bytes, pdf)
      else {
        const copy = await PDFDocument.load(bytes)
        assert.equal(copy.getPageCount(), 2)
        assert.equal(copy.catalog.get(PDFName.of('OpenAction')).get(PDFName.of('N')).toString(), '/Print')
      }
    }
    console.log('PASS saved receipt card, both signature states, original download, view and print copy')
    await open()
    await editor.getByText(/Email sent/).waitFor()
    await page.setViewportSize({width:1340,height:990})
    if(process.env.P4_SCREEN) await page.screenshot({path:process.env.P4_SCREEN+'receipt.png'})
    for (const width of [320,390,768,1280]) {
      await page.setViewportSize({width,height:850})
      assert.ok(await editor.evaluate(el=>[el,...el.querySelectorAll('.delivery-body,.delivery-fields,.delivery-attachment,.delivery-actions')].every(n=>n.scrollWidth<=n.clientWidth+1)), 'Receipt overflow '+width)
    }
    assert.equal((await write(final.revision, {}, true)).status, 409)
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0].pdf, pdf)
    assert.equal(sent[0].receipt.customer.email, 'demo@example.invalid')
    console.log('PASS service access, save/reopen, narrow layout, signatures, locking, two-page PDF and simulated email')
    const warranty = await (await fetch(path(1))).json()
    const item = { ...warranty.receipt.items[0], serial: 'A'.repeat(250), problem: 'Long description. '.repeat(150) }
    const long = await fetch(path(1), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: warranty.revision, action: 'save', engineer: 'Demo', whatsapp: '', items: [item, item] }),
    })
    assert.equal(long.status, 200)
    const next = await long.json()
    assert.match(next.receipt.number, /\/0002$/)
    const pages = await fetch(path(1) + '/pdf?revision=' + next.revision)
    assert.ok(next.receipt.warrantyVersion)
    const expanded = await pages.arrayBuffer()
    capturePdf('receipt-long', expanded)
    assert.ok((await PDFDocument.load(expanded)).getPageCount() > 2) // multiple body pages + one warranty page
    console.log('PASS multi-product warranty receipt with long text, pagination and sequential number')
    await admin.execute("UPDATE tickets SET email='' WHERE id=?", [ids[2][0]])
    let offline = await (await fetch(path(2))).json()
    for (const change of [
      {action:'save',engineer:'Demo',whatsapp:'',items:offline.receipt.items},
      ...['engineer','customer'].map(role=>({action:'sign',role,name:'Customer',consent:true,strokes:[[[10,10],[140,95]]] }))
    ]) {
      const res=await fetch(path(2),{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision:offline.revision,amcRevision:offline.receipt.amcException.revision,...change})})
      assert.equal(res.status,200)
      offline=await res.json()
    }
    assert.ok(offline.receipt.customerInk && offline.receipt.engineerInk && !offline.emailedAt)
    assert.equal((await fetch(path(2)+'/pdf?revision='+offline.revision)).status,200)
    assert.equal(sent.length,1)
    console.log('PASS missing email, reversed signature order, no send and signed PDF remains available')
  } finally {
    await browser.close()
  }
})
