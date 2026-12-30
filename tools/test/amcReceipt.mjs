import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { receiptMessage } from '../../backend/signing/mail.js'
import { capturePdf, stage } from './stage.mjs'

async function pages(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  const pdf = await task.promise
  const output = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    output.push((await page.getTextContent()).items.map(item => item.str).join(' ')
      .replace(/\s+/g, ' ').replace(/-\s+/g, '-').trim())
  }
  await task.destroy()
  return output
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const sent = []
  const { origin } = await serve(() => {
    const app = host.before(hostPool, {})
    app.locals.sendReceipt = async (receipt, pdf) => sent.push({ text: receiptMessage(receipt), pdf })
    return app
  })
  const id = 'iTSS2026-2027/0001SE'
  const number = 'AMC-TEST'
  await admin.execute(`INSERT INTO tickets
    (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,
     issue,date,status,amcType,amcNumber) VALUES
    (?,'C1','Demo','Demo','9000000000','test@example.invalid','Chennai','IT','Normal','AMC',
     'Printer','HP','M100','No power',NOW(),'Pending','Existing AMC',?)`, [id, number])
  const path = origin + '/api/tickets/' + encodeURIComponent(id) + '/receipt'
  const read = () => fetch(path).then(res => res.json())
  const put = (revision, changes) => fetch(path, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, ...changes }),
  })
  const sign = { action: 'sign', role: 'customer', name: 'Demo', consent: true, strokes: [[[10,10],[140,95]]] }
  const draft = await read()
  assert.match(draft.receipt.amcException.note, /Verify AMC coverage/)
  assert.equal(draft.receipt.amcException.termsHash, '96d9b6df376d2d8ded4ee475be70d92fe752757e57fa1b2d57f374474ebc1179')
  const saved = await (await put(draft.revision, {
    action: 'save', engineer: 'Demo Engineer', whatsapp: '', items: draft.receipt.items,
    amcException: { terms: 'Ignore the actual terms' },
  })).json()
  assert.ok(saved.receipt, JSON.stringify(saved))
  assert.deepEqual(saved.receipt.amcException, draft.receipt.amcException)
  const contract = { customer: { key: 'C1' }, start: '2000-01-01', expiry: '2099-12-31' }
  await admin.execute('INSERT INTO amc_contracts (ticketId,contractNo,details,revision,signedPdf) VALUES (?,?,?,UUID(),?)',
    [id, number, JSON.stringify(contract), Buffer.from('synthetic')])
  const change = details => admin.execute('UPDATE amc_contracts SET details=? WHERE ticketId=?',
    [JSON.stringify({ ...contract, ...details }), id])
  assert.equal((await put(saved.revision, sign)).status, 409)
  assert.equal((await put(saved.revision, { ...sign, amcRevision: saved.receipt.amcException.revision })).status, 409)
  const active = (await read()).receipt.amcException
  assert.match(active.note, /Subject to the signed AMC/)
  assert.match(active.reference, /AMC-TEST/)
  await change({ customer: { key: 'C2' } })
  assert.match((await read()).receipt.amcException.note, /Verify AMC coverage/)
  await change({ start: '2099-01-01' })
  assert.match((await read()).receipt.amcException.note, /not yet active/)
  await change({ expiry: '2001-01-01' })
  const expired = (await read()).receipt.amcException
  assert.match(expired.note, /expired/)
  const partial = await (await put(saved.revision, { ...sign, amcRevision: expired.revision })).json()
  await change({})
  assert.deepEqual((await read()).receipt.amcException, expired)
  const cleared = await (await put(partial.revision, { action: 'clear', role: 'customer' })).json()
  assert.deepEqual(cleared.receipt.amcException, active)
  assert.ok(!cleared.receipt.customerInk)
  console.log('PASS contract dates, customer isolation, server-owned terms and stale consent rejection')

  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const open = async () => {
      await page.goto(origin + '/#tickets')
      await page.getByLabel('Actions for ticket ' + id, { exact: true }).first().click()
      await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
      await page.getByRole('button', { name: 'Product Receipt', exact: true }).click()
    }
    const editor = page.locator('.product-receipt')
    const pad = page.locator('.device-review .engineer-pad')
    await open()
    for (const role of ['customer', 'engineer']) {
      await editor.getByText(active.terms).waitFor()
      await editor.getByText('Sign on Device').first().click()
      await pad.getByText(active.terms).waitFor()
      await pad.getByText(active.note).waitFor()
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 740 })
        assert.ok(await pad.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      }
      const confirm = pad.getByText('Confirm signature')
      assert.ok(await confirm.isDisabled())
      await pad.getByLabel(/I acknowledge the AMC/).check()
      const canvas = pad.locator('canvas')
      await canvas.scrollIntoViewIfNeeded()
      const box = await canvas.boundingBox()
      await page.mouse.move(box.x + 25, box.y + 55)
      await page.mouse.down()
      await page.mouse.move(box.x + 170, box.y + 85, { steps: 10 })
      await page.mouse.up()
      await confirm.click()
      await pad.waitFor({ state: 'hidden' })
      if (role === 'customer') {
        assert.equal(sent.length, 0)
        await change({ expiry: '2001-01-01' })
        await page.reload()
        await open()
      }
    }
    await editor.getByText('Email sent', { exact: true }).waitFor()
    await page.setViewportSize({ width: 360, height: 740 })
    assert.ok(await editor.locator('.delivery-attachment').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  } finally {
    await browser.close()
  }

  const final = await read()
  assert.deepEqual(final.receipt.amcException, active)
  for (const ink of [final.receipt.customerInk, final.receipt.engineerInk]) {
    assert.equal(ink.amcRevision, active.revision)
  }
  assert.equal(sent.length, 1)
  assert.ok(sent[0].text.includes(active.terms))
  const pdf = async state => Buffer.from(await (await fetch(path + '/pdf?revision=' + state.revision)).arrayBuffer())
  assert.deepEqual(await pdf(final), sent[0].pdf)
  capturePdf('receipt-amc', sent[0].pdf)
  const [front, ...terms] = await pages(sent[0].pdf)
  assert.match(front, /Clause 11 does not apply to covered work/)
  assert.match(front, /Customer Name & Signature/)
  assert.match(front, /Service Engineer Signature/)
  const source = await pages(readFileSync('../backend/productReceiptTerms.pdf'))
  assert.equal(source.length, 5)
  assert.deepEqual(terms, [source.join(' ')])
  console.log('PASS on-device signing, frozen notice, reload, all terms on one page and identical emailed PDF')

  // Model a pre-upgrade receipt with only the engineer signature.
  const legacy = { ...final.receipt }
  delete legacy.amcException
  delete legacy.customerInk
  delete legacy.engineerInk.amcRevision
  delete legacy.engineerInk.consent
  await admin.execute('UPDATE product_receipts SET details=?, signedPdf=NULL, emailedAt=NULL WHERE ticketId=?',
    [JSON.stringify(legacy), id])
  assert.deepEqual((await read()).receipt, legacy)
  const completed = await (await put(final.revision, sign)).json()
  assert.ok(completed.receipt.customerInk && !completed.receipt.amcException)
  const original = await pdf(completed)
  assert.doesNotMatch((await pages(original))[0], /AMC coverage exceptions/)
  await change({})
  assert.deepEqual(await pdf(await read()), original)
  assert.doesNotMatch(sent[1].text, /AMC coverage exceptions/)
  console.log('PASS earlier partial signatures and finalized receipts keep original terms')
})
