import { stage } from './stage.mjs'
import { checkReportProductMenu } from './reportProductMenu.mjs'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { serviceCallStatuses } from '../../shared/recordOptions.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  let attempts=0
  const { origin } = await serve(() => {
    const app=host.before(hostPool, {})
    app.locals.sendReceipt=async()=>{ if(++attempts===1)throw Error('Test mail failure') }
    return app
  })
  const id = 'iTSS2026-2027/0048SE'
  await admin.execute(
    "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status) VALUES (?,'C48','Arjun Systems','Arjun Kumar','9000000000','demo@example.invalid','Chennai','IT','Normal','Service request','Microtek Inverter 850 VA','','','Board fault','2026-12-28 04:30:00','Pending')",
    [id],
  )
  const path = origin + '/api/tickets/' + encodeURIComponent(id)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    page.on('response', (r) => {
      if (!r.ok() && r.url().includes('/tickets/')) console.log(r.status(), r.url())
    })
    await page.goto(origin + '/#tickets')
    await page
      .getByLabel('Actions for ticket ' + id, { exact: true })
      .first()
      .click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    const open = () => page.getByRole('button', { name: 'Service Report', exact: true }).first().click()
    const editor = page.locator('dialog.call-workflow')
    const button = (name) => editor.getByRole('button', { name, exact: true })
    const status = (i) => button(serviceCallStatuses[i])
    const select = (i) => status(i).click()
    const receipt = page.locator('dialog.product-receipt')
    const reopen = async () => {
      await button('Back to tickets').click()
      await open()
      await editor.waitFor()
    }
    const snapshot = async (label) => {
      if (process.env.CALL_SCREEN)
        await page.screenshot({ path: process.env.CALL_SCREEN + label + '.png' })
    }
    await open()
    await editor
      .getByLabel('Action taken by the service engineer')
      .fill('Inspected the unit and found a faulty charging board.')
    await editor
      .getByLabel('Service engineer’s recommendation')
      .or(editor.locator('textarea[name=recommendation]'))
      .fill('Take the unit to the service center for repair.')
    await select(1)
    await editor.getByText('Pending').first().waitFor()
    await snapshot('receipt')
    assert.equal(await editor.getByText('Pending').count(), 2)
    assert.equal(await button('Save PDF').count(), 0)
    await editor.getByLabel('Service charges (₹)').fill('250')
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [768, 820],
      [1024, 768],
      [1366, 768],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(
        await editor.evaluate((dialog) =>
          [
            dialog,
            ...dialog.querySelectorAll(
              '.call-options button,.report-actions,.report-editor,.call-panel,.call-summary,.call-signature',
            ),
          ].every((el) => el.scrollWidth <= el.clientWidth + 1),
        ),
        'overflow ' + width,
      )
      if (width === 390) await snapshot('mobile')
    }
    await button('Open Product Receipt').click()
    await receipt.waitFor()
    assert.equal(await receipt.getByLabel('Service engineer name').inputValue(), 'R. Kadhirvelan')
    await receipt.getByText('Save receipt').click()
    await receipt.getByText('Saved', { exact: true }).waitFor()
    await receipt.getByLabel('Close', { exact: true }).click()
    await editor.getByText(/^PRN-/).waitFor()
    await reopen()
    assert.equal(await status(1).getAttribute('aria-pressed'), 'true')
    assert.equal(await editor.getByLabel('Service charges (₹)').inputValue(), '250')
    for (const role of ['customer', 'engineer']) {
      const { revision } = await (await fetch(path + '/receipt')).json()
      const result = await fetch(path + '/receipt', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          revision,
          action: 'sign',
          role,
          name: 'Demo Customer',
          consent: true,
          strokes: [
            [
              [30, 110],
              [85, 30],
              [70, 120],
              [120, 80],
              [138, 110],
              [235, 60],
            ],
          ],
        }),
      })
      assert.ok(result.ok, await result.text())
      await reopen()
      await editor.getByText('Signed', { exact: true }).first().waitFor()
      assert.equal(
        await editor.getByText('Signed', { exact: true }).count(),
        role === 'customer' ? 1 : 2,
      )
    }
    await button('Open Product Receipt').click()
    await receipt.getByText('Not sent',{exact:true}).waitFor()
    assert.equal(attempts,1)
    page.once('dialog',dialog=>dialog.accept())
    await receipt.getByRole('button',{name:'Send email',exact:true}).click()
    await receipt.getByText('Email sent',{exact:true}).waitFor()
    assert.equal(attempts,2)
    await page.keyboard.press('Escape')
    await receipt.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1536, height: 1024 })
    for (const i of [2, 3]) {
      await select(i)
      await button('Save Status').click()
      await editor.getByText('Status saved', { exact: true }).waitFor()
      await reopen()
      assert.equal(await status(i).getAttribute('aria-pressed'), 'true')
      const field = editor.getByRole('textbox', {
        name: i === 2 ? 'Cancellation reason' : 'Reason for escalation or refusal',
        exact: true,
      })
      assert.equal(await field.inputValue(), '')
      if (i === 3) assert.equal(await editor.getByLabel('Next steps').inputValue(), '')
      await field.fill('Reason ' + i)
      if (i === 3) await editor.getByLabel('Next steps').fill('Arrange a follow-up')
      await button('Save Status').click()
      await editor.getByText('Status saved', { exact: true }).waitFor()
      await reopen()
      assert.equal(await status(i).getAttribute('aria-pressed'), 'true')
      assert.equal(await field.inputValue(), 'Reason ' + i)
      if (i === 3)
        assert.equal(await editor.getByLabel('Next steps').inputValue(), 'Arrange a follow-up')
    }
    await select(0)
    await button('Save Report').click()
    await editor.getByText('Report saved', { exact: true }).waitFor()
    await reopen()
    await button('Save PDF').waitFor()
    assert.equal(await status(0).getAttribute('aria-pressed'), 'true')
    assert.equal(await editor.getByLabel('Charges (₹)', { exact: true }).inputValue(), '250')
    await snapshot('completed')
    await button('Add Product').click()
    await checkReportProductMenu(page, editor.getByRole('combobox', { name: 'Product Name' }))
    await button('Remove Product').click()
    const [[row]] = await admin.query('SELECT status FROM tickets WHERE id=?', [id])
    assert.equal(row.status, 'Pending')
    const result = await (await fetch(path + '/receipt')).json()
    assert.ok(result.receipt.customerInk && result.receipt.engineerInk && result.emailedAt)
    // Older reports could be signed before document routing existed.
    const readReport = async () => (await fetch(path + '/report?editor=1')).json()
    const { report } = await readReport()
    const [[ticket]] = await admin.query('SELECT * FROM tickets WHERE id=?', [id])
    report.callStatus = serviceCallStatuses[1]
    const { hash } = snapshotOf({ ...ticket, details: report })
    report.signatures = {
      hash: hash.toString('hex'),
      engineer: { name: report.engineer, signedAt: '2026-12-28 05:00 UTC', strokes: [[[5,10],[120,85]]] },
    }
    await admin.execute('UPDATE service_reports SET details=? WHERE ticketId=?', [JSON.stringify(report),id])
    page.once('dialog', dialog => dialog.accept())
    await reopen()
    await editor.getByText('Previously signed Service Report').waitFor()
    await button('Save PDF').waitFor()
    await button('Open Product Receipt').click()
    await receipt.getByText('Email sent',{exact:true}).waitFor()
    assert.equal(attempts,2)
    await page.keyboard.press('Escape')
    assert.deepEqual((await readReport()).signatures, report.signatures)
    assert.deepEqual(errors, [])
    console.log(
      'PASS all four workflows, signed receipt, status notes, reopening, pricing, responsive borders, independent ticket status',
    )
  } finally {
    await browser.close()
  }
})
