import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { checkAmcTerms } from './amcPages.mjs'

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
  const path = (i) => origin + '/api/tickets/' + encodeURIComponent(ids[i][0]) + '/amc'
  const n = 2
  assert.equal((await fetch(path(1))).status, 409)
  const state = () => fetch(path(n)).then((res) => res.json())
  const write = (revision, data) =>
    fetch(path(n), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, ...data }),
    })
  const before = await state()
  assert.ok(!before.contract.number)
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
      if (!res.ok() && res.url().includes('/amc')) console.log(res.status(), await res.text())
    })
    await page.goto(origin + '/#tickets')
    await page
      .getByLabel('Actions for ticket ' + ids[n][0], { exact: true })
      .first()
      .click()
    await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
    const open = () => page.getByRole('button', { name: 'AMC Contract', exact: true }).click()
    await open()
    const editor = page.locator('.amc-contract')

    await editor.getByLabel('Start date').fill('2027-01-01')
    await editor.getByLabel('Expiry date').fill('2027-12-31')
    await editor.getByLabel('Authorized signatory').fill('Test Person')
    await editor.getByLabel('Preventive maintenance visits').fill('4')
    await editor.getByLabel('Breakdown calls').fill('6')
    await editor.getByLabel('Rate (₹)').fill('5800')
    await editor.getByLabel('Serial number').fill('852963741')
    await editor.getByText(/Grand total.*6,844/).waitFor()
    await editor.getByText('Save contract').click()
    await editor.getByText('Saved', { exact: true }).waitFor()
    const saved = await state()
    assert.ok(saved.contract.number.endsWith('/AMC-0001'))

    assert.equal((await write(before.revision, { action: 'save' })).status, 409)
    await editor.getByLabel('Close', { exact: true }).click()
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
    assert.ok(final.contract.authorizedInk.sealed && final.contract.customerInk)
    const detail = await (await fetch(path(n).replace(/\/amc$/, '?view=history'))).json()
    assert.equal(detail.amc.status, 'signed')
    assert.equal(detail.amc.number, final.contract.number)
    assert.equal(detail.amc.start, final.contract.start)
    assert.equal(detail.amc.expiry, final.contract.expiry)
    const deletion = await fetch(path(n), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-Record-Version': final.revision },
      body: '{}',
    })
    assert.equal(deletion.status, 409)
    assert.match((await deletion.json()).error, /Signed AMC/)
    assert.equal((await write(final.revision, { action: 'clear', role: 'customer' })).status, 409)
    const pdf = Buffer.from(
      await (await fetch(path(n) + '/pdf?revision=' + final.revision)).arrayBuffer(),
    )
    capturePdf('amc', pdf)
    assert.equal((await checkAmcTerms(pdf)).length, 1, 'Expected one contract page before the terms')
    const download = await fetch(path(n) + '/pdf?download=1&revision=' + final.revision)
    assert.match(download.headers.get('content-disposition'), /^attachment/)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf)

    const history = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
    history.setDefaultTimeout(6000)
    await history.goto(origin + '/#amc')
    await history.locator('.amc-history article .customer-menu-trigger').first().click()
    await history.getByRole('menuitem', { name: 'View AMC' }).click()
    const summary = history.locator('.amc-view')
    await summary.getByText('Signed', { exact: true }).nth(1).waitFor()
    assert.equal(await summary.getByText('Sign on Device').count(), 0)
    if (process.env.AMC_SIGNED_SCREEN)
      await history.screenshot({ path: process.env.AMC_SIGNED_SCREEN })
    await history.evaluate(() => {
      window.openedPdfs = []
      window.open = url => window.openedPdfs.push(url)
    })
    for (const label of ['Preview / Print', 'Export PDF'])
      await summary.getByText(label, { exact: true }).click()
    const preview = new URL(path(n)).pathname + '/pdf?revision=' + final.revision
    assert.deepEqual(await history.evaluate(() => window.openedPdfs), [preview, preview + '&download=1'])
    await summary.getByLabel('Close', { exact: true }).click()
    await history.locator('.amc-history article .customer-menu-trigger').first().click()
    await history.getByRole('menuitem', { name: 'Edit AMC', exact: true }).click()
    const signedContract = history.locator('.amc-contract')
    await signedContract.getByText('Both signatures saved. This contract is final.').waitFor()
    assert.ok(await signedContract.getByLabel('Start date').isDisabled())
    assert.equal(await signedContract.getByText('Clear signature').count(), 0)
    await history.close()

    const ref = await fetch(origin + '/api/amc-references', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer: ids[n][1], term: 'AMC-0001' }),
    })
    assert.equal((await ref.json())[0].amcExpiry, '2027-12-31')
    for (const type of ['Existing AMC', 'AMC Renewal']) {
      await admin.execute(
        "UPDATE tickets SET requestType='AMC',customer=?,amcNumber=?,amcType=? WHERE id=?",
        [ids[n][1], saved.contract.number, type, ids[1][0]],
      )
      const other = await (await fetch(path(1))).json()
      assert.equal(other.linked, type === 'Existing AMC')
      assert.equal(other.contract.items[0].rate, '5800')
      if (!other.linked) {
        assert.ok(!other.contract.customerInk && !other.contract.authorizedInk)
        const details = {
          ...other.contract,
          date: '2027-12-01',
          time: '14:00',
          person: 'Test',
          start: '2028-01-01',
          expiry: '2028-12-31',
          items: Array(18).fill(other.contract.items[0]),
        }
        const saveRenewal = (confirmed) => fetch(path(1), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save', revision: other.revision, details, confirmed }),
        })
        assert.equal((await saveRenewal(false)).status, 400)
        const renewed = await saveRenewal(true)
        assert.equal(renewed.status, 200)
        const result = await renewed.json()
        assert.ok(result.contract.number.endsWith('/AMC-0002'))
        const long = await fetch(path(1) + '/pdf?revision=' + result.revision)
        const expanded = await long.arrayBuffer()
        capturePdf('amc-long', expanded)
        assert.ok((await checkAmcTerms(expanded)).length > 1, 'Expected multiple contract pages')
      }
    }
    console.log(
      'PASS AMC creation, mobile, signatures, seal, final document, export, lookup, renewal and long PDF',
    )
  } finally {
    await browser.close()
  }
})
