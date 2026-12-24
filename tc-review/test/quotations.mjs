import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'
import { migrateService } from '../../backend/migrate.js'
import { quotationDay, quotationNumber } from '../../shared/reports/quotation.mjs'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'

const { PDFDocument } = createRequire(new URL('../../backend/package.json', import.meta.url))('pdf-lib')

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve(url => host.team(hostPool, {
    pool: featurePool, port: new URL(url).port,
  }))

  async function api(path, body, expected = 200, method = body ? 'POST' : 'GET', version) {
    const headers = { 'Content-Type': 'application/json', origin }
    if (version) headers['X-Record-Version'] = version
    const res = await fetch(origin + '/api/' + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = res.status === 204 ? null : await res.json()
    assert.ok([expected].flat().includes(res.status), method + ' ' + path + ' ' + res.status + ' ' + data?.error)
    if (method === 'GET' && res.ok && path.startsWith('quotations/')) {
      assert.ok(data.editVersion)
      assert.equal(res.headers.get('X-Record-Version'), data.editVersion)
    }
    return data
  }

  const { products } = await api('products')
  const item = name => ({
    name, productId: products.find(p => p.name === name).id,
    price: '590', quantity: 2, inclusive: true, sgst: 9, cgst: 9,
  })
  const laptop = item('Laptop')
  const leapYear = Math.ceil((new Date().getFullYear() + 1) / 4) * 4
  const metadata = { subject: 'Network equipment', reference: 'RFQ-3', validUntil: leapYear + '-02-29' }
  const quote = {
    name: 'Alpha', mobile: '+91 (55533) 00222',
    requestId: randomUUID(), products: [laptop], totalPaise: 1, ...metadata,
  }
  const expired = { ...quote, requestId: randomUUID(), validUntil: '2001-01-01' }
  assert.match((await api('quotations', expired, 400)).error, /quotation date/)
  const [[count]] = await admin.query('SELECT COUNT(*) AS n FROM quotations')
  assert.equal(count.n, 0)
  const today = await api('quotations', { ...expired, validUntil: quotationDay() }, 201)
  const old = await api('quotations/' + today.id, expired, 200, 'PUT', today.editVersion)
  assert.equal(old.validUntil, expired.validUntil)
  assert.equal((await api('quotations', expired)).id, today.id)
  await api('quotations/' + today.id, {}, 204, 'DELETE', old.editVersion)
  console.log('PASS past expiry rollback, same-day issue, historical edit and retry')
  const create = () => api('quotations', quote, [201, 200])
  const [saved, retry] = await Promise.all([create(), create()])
  assert.equal(saved.totalPaise, 118000)
  assert.deepEqual(saved, retry)
  for (const [key, value] of Object.entries(metadata)) assert.equal(saved[key], value)
  for (const patch of [{ validUntil: '2027-02-29' }, { subject: 'x'.repeat(256) }, { reference: 1 }]) {
    await api('quotations', { ...quote, ...patch }, 400)
  }
  await api('quotations', { ...quote, name: 'Another' }, 409)
  for (const patch of [{ quantity: 0 }, { productId: 0 }, { price: '3.004' }, { sgst: 18 }]) {
    await api('quotations', { ...quote, products: [{ ...laptop, ...patch }] }, 400)
  }
  await api('quotations', { ...quote, products: [item('Router'), { ...laptop, name: 'Stale' }] }, 409)
  await api('quotations/9000', null, 404)
  assert.equal((await api('quotations/search', {})).rows.length, 1)
  await migrateService(admin)
  assert.deepEqual(await api('quotations/' + saved.id), saved)
  for (const column of ['requestId', 'createdAt']) {
    await assert.rejects(hostPool.query('UPDATE quotations SET ?? = ?? WHERE 1=0', [column, column]),
      { code: 'ER_COLUMNACCESS_DENIED_ERROR' })
  }
  for (let i = 0; i < 10; i++) {
    await api('quotations', { ...quote, requestId: randomUUID(), name: 'Beta', mobile: '5553300233', products: [item('Router')] }, 201)
  }
  const search = term => api('quotations/search', { term })
  const first = await search('')
  assert.equal(first.rows.length, 10)
  assert.equal((await api('quotations/search', { before: first.next })).rows[0].id, saved.id)
  for (const term of ['alPHa', 'LapT', quotationNumber(saved.id), '5553300222', '+91 55533-00222',
    '05553300222', '00915553300222', '3300222']) {
    assert.deepEqual((await search(term)).rows.map(row => row.id), [saved.id])
  }
  assert.deepEqual((await search('phone5553300222')).rows, [])
  assert.deepEqual((await search('+()')).rows, [])
  const byPhone = await search('55533')
  assert.equal(byPhone.rows.length, 10)
  const last = await api('quotations/search', { term: '55533', before: byPhone.next })
  assert.deepEqual(last.rows.map(row => row.id), [saved.id])
  assert.ok(!('mobile' in last.rows[0]))
  console.log('PASS manual quotation phone matching, partial numbers, prefixes and pagination')
  const monitor = item('Monitor')
  const original = await api('quotations', {
    ...quote, requestId: randomUUID(), name: 'Draft', products: [monitor],
  }, 201)
  const path = 'quotations/' + original.id
  const changes = { name: 'Revised', products: [{ ...monitor, quantity: 3 }], totalPaise: 1 }
  assert.deepEqual(await api(path), original)
  await api(path, changes, 428, 'PUT')
  await api(path, {}, 428, 'DELETE')
  const { categoryId } = products.find(p => p.id === monitor.productId)
  const current = (await api('products?view=master')).products.find(p => p.id === monitor.productId)
  await api('products/types/' + monitor.productId, { categoryId, name: 'Renamed monitor' }, 200, 'PUT', current.editVersion)
  await api(path, { ...changes, products: [monitor, monitor] }, 409, 'PUT', original.editVersion)
  const updated = await api(path, changes, 200, 'PUT', original.editVersion)
  assert.equal(updated.id, original.id)
  assert.equal(updated.created, original.created)
  assert.equal(updated.products[0].name, monitor.name)
  assert.equal(updated.totalPaise, 177000)
  assert.ok(updated.editVersion && updated.editVersion !== original.editVersion)
  assert.equal((await search('Revised')).rows[0].editVersion, updated.editVersion)
  await api(path, { ...changes, name: 'Stale edit' }, 409, 'PUT', original.editVersion)
  await api(path, {}, 409, 'DELETE', original.editVersion)
  assert.deepEqual(await api(path), updated)
  await api(path, {}, 204, 'DELETE', updated.editVersion)
  await api(path, null, 404)
  assert.equal((await search('Revised')).rows.length, 0)
  assert.deepEqual(await api('quotations/' + saved.id), saved)
  console.log('PASS quotation editing, historical names, stale and missing version rejection, scoped deletion')
  await api('customers/import', {
    customers: [
      { name: 'Test buyer', mobile: '1234567890', address: 'Sample', email: 'test@example.test' },
      ...Array.from({ length: 11 }, (_, i) => ({
        name: 'Directory sample ' + i, mobile: '90000000' + String(i).padStart(2, '0'),
      })),
    ],
  })
  console.log('PASS migration replay, write permissions, server totals, retry, validation, search and pagination')

  for (const [width, executablePath] of [
    [1440, 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
    [390, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
  ]) {
    const browser = await chromium.launch({ executablePath })
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 })
      page.setDefaultTimeout(9000)
      const errors = []
      page.on('pageerror', err => errors.push(err.message))
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
      await page.goto(origin + '/#tickets')
      if (width < 500) await page.getByRole('button', { name: 'Open menu' }).click()
      await page.getByRole('link', { name: 'Quotation', exact: true }).click()
      const app = page.locator('.quotations')
      const dialog = app.getByRole('dialog')
      async function confirmDiscard(action, discard = false) {
        const waiting = page.waitForEvent('dialog')
        const trigger = action()
        const prompt = await waiting
        assert.equal(prompt.message(), 'Discard unsaved quotation changes?')
        if (discard) await prompt.accept()
        else await prompt.dismiss()
        await trigger
      }
      async function choose(id, action) {
        const button = app.getByRole('button', { name: 'Actions for ' + quotationNumber(id), exact: true })
        await button.click()
        const menu = app.getByRole('menu')
        await menu.waitFor()
        assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['View', 'Edit', 'Delete'])
        await menu.getByRole('menuitem', { name: action, exact: true }).click()
      }
      const topSearch = app.getByLabel('Search quotations')
      if (width < 500) {
        const firstRow = app.locator('.quote-row').first()
        await firstRow.waitFor()
        await page.evaluate(() => document.fonts.ready)
        for (const narrow of [320, 360, width]) {
          await page.setViewportSize({ width: narrow, height: 900 })
          await page.waitForFunction(() => {
            const input = document.querySelector('.quotations .ticket-search-bar input')
            const style = getComputedStyle(input)
            const canvas = document.createElement('canvas').getContext('2d')
            canvas.font = style.fontSize + ' ' + style.fontFamily
            const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            return canvas.measureText(input.placeholder).width <= available
          })
          assert.equal(await topSearch.getAttribute('aria-description'), 'Name, phone, quote no. or product')
          const button = firstRow.getByRole('button')
          const box = await firstRow.boundingBox()
          const action = await button.boundingBox()
          assert.ok(box.x + box.width - action.x - action.width <= 20)
          assert.ok(await firstRow.evaluate(el => el.scrollWidth <= el.clientWidth))
          await button.click()
          const menu = await firstRow.getByRole('menu').boundingBox()
          assert.ok(menu.x >= 0 && menu.x + menu.width <= narrow)
          await page.keyboard.press('Escape')
        }
        console.log('PASS narrow search hint, full accessible description and right-aligned menu')
      }
      await topSearch.fill('5553300222')
      await app.getByText('No matching customers', { exact: true }).waitFor()
      await app.locator('.quote-row').getByText('Alpha', { exact: true }).waitFor()
      assert.equal(await app.locator('.quote-row').count(), 1)
      await topSearch.clear()
      const dialogSearch = dialog.getByLabel('Search customers')
      const customers = app.getByRole('region', { name: 'Matching customers' })
      const pickBuyer = customers.getByRole('button', { name: /Test buyer/ })
      async function startForBuyer(term) {
        await topSearch.fill(term)
        await app.getByText('No matching quotations.').waitFor()
        await pickBuyer.click()
        assert.equal(await dialog.getByLabel('Customer name').inputValue(), 'Test buyer')
        assert.equal(await dialogSearch.count(), 0)
        assert.equal(await dialog.getByLabel('Mobile number').inputValue(), '1234567890')
        assert.equal(await dialog.getByLabel('Email ID').inputValue(), 'test@example.test')
        assert.equal(await dialog.getByLabel('Address').inputValue(), 'Sample')
      }
      assert.equal(await customers.count(), 0)
      await startForBuyer('  TeST BUy  ')
      await dialog.getByRole('button', { name: 'Close' }).click()
      await pickBuyer.waitFor()
      await topSearch.fill('directory sample')
      await customers.getByRole('button', { name: 'Next' }).click()
      await customers.getByText('Page 2').waitFor()
      await customers.getByRole('button', { name: /Directory sample 0/ }).waitFor()
      await startForBuyer('+91 12345 67890')
      await dialog.getByRole('button', { name: 'Close' }).click()
      await topSearch.fill('unknown customer')
      await customers.getByText('No matching customers').waitFor()
      await topSearch.fill('7890')
      await pickBuyer.waitFor()
      assert.ok(await customers.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await topSearch.clear()
      await customers.waitFor({ state: 'detached' })
      console.log('PASS quotation customer name, phone, pagination, prefill, cancel, no result and clear at width', width)
      await app.getByRole('button', { name: 'Create Quotation' }).click()
      assert.equal(await dialog.getByLabel('Customer name').inputValue(), '')
      assert.equal(await dialogSearch.count(), 0)
      const subject = dialog.getByLabel('Subject', { exact: true })
      const expiry = dialog.getByLabel('Valid until')
      assert.equal(await expiry.getAttribute('min'), quotationDay())
      await expiry.fill('2001-01-01')
      assert.ok(await expiry.evaluate(el => el.validity.rangeUnderflow))
      await expiry.fill('')
      await subject.fill('Unsaved subject')
      await confirmDiscard(() => page.keyboard.press('Escape'))
      await confirmDiscard(() => page.evaluate(() => { location.hash = 'dashboard' }))
      assert.equal(await subject.inputValue(), 'Unsaved subject')
      await subject.fill('')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      await app.getByRole('button', { name: 'Create Quotation' }).click()
      await subject.fill('Discard me')
      await confirmDiscard(() => dialog.getByRole('button', { name: 'Close' }).click(), true)
      await dialog.waitFor({ state: 'detached' })
      await app.getByRole('button', { name: 'Create Quotation' }).click()
      assert.equal(await subject.inputValue(), '')
      console.log('PASS quotation draft, discard, reverted fields, navigation and expiry', width)
      const name = width < 500 ? 'Test buyer' : 'Manual entry'
      if (width < 500) {
        await dialog.getByRole('button', { name: 'Close' }).click()
        await startForBuyer('1234567890')
      } else await dialog.getByLabel('Customer name').fill(name)
      if (width > 500) {
        await dialog.getByLabel('Subject', { exact: true }).fill(metadata.subject)
        await dialog.getByLabel('Reference', { exact: true }).fill(metadata.reference)
        await dialog.getByLabel('Valid until').fill(metadata.validUntil)
      }
      const lines = dialog.locator('.quote-line')
      const row = lines.first()
      await row.getByRole('combobox', { name: 'Product Name' }).fill('Laptop')
      await row.getByRole('option', { name: 'Laptop', exact: true }).click()
      const base = row.getByLabel('Unit price')
      const inclusive = row.getByLabel('Unit total')
      await base.fill('500')
      await row.getByLabel('Quantity').fill('2')
      await row.getByLabel('SGST').selectOption('18')
      assert.ok(await row.getByLabel('CGST').isDisabled())
      await row.getByLabel('SGST').selectOption('9')
      await row.getByLabel('CGST').selectOption('9')
      assert.equal(await inclusive.inputValue(), '590.00')
      await inclusive.fill('1180')
      assert.equal(await base.inputValue(), '1000.00')
      await inclusive.fill('590')
      await dialog.getByText('Grand total ₹1,180.00').waitFor()
      await dialog.getByRole('button', { name: 'Add Product' }).click()
      await lines.last().getByRole('combobox', { name: 'Product Name' }).fill('Router')
      await lines.last().getByRole('option', { name: /^Router/ }).click()
      await lines.last().getByLabel('Unit price').fill('20')
      await dialog.getByText('Grand total ₹1,200.00').waitFor()
      await dialog.getByRole('button', { name: 'Add Product' }).click()
      await lines.last().getByRole('button', { name: 'Remove Product' }).click()
      assert.equal(await lines.count(), 2)
      assert.ok(await dialog.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth))
      if (width > 500) {
        const download = page.waitForEvent('download')
        await dialog.getByRole('button', { name: 'Export PDF' }).click()
        const pdf = await download
        assert.match(pdf.suggestedFilename(), /^Q-\d+\.pdf$/)
        assert.equal(readFileSync(await pdf.path()).subarray(0, 4).toString(), '%PDF')
      } else await dialog.getByRole('button', { name: 'Save quotation' }).click()
      await dialog.getByText('Quotation saved.').waitFor()
      assert.equal(await topSearch.inputValue(), '')
      await dialog.getByRole('button', { name: 'Close' }).click()
      await page.reload()
      await app.getByLabel('Search quotations').fill(name)
      if (width < 500) {
        await pickBuyer.waitFor()
        await app.locator('.quote-row').first().waitFor()
      }
      const matching = await search(name)
      assert.equal(matching.rows.length, 1)
      const current = matching.rows[0]
      const number = quotationNumber(current.id)
      await choose(current.id, 'View')
      await dialog.getByText('Grand total ₹1,200.00').waitFor()
      assert.equal(await dialog.locator('.quote-saved').count(), 2)
      if (width > 500) {
        await dialog.getByText('Subject Network equipment').waitFor()
        await dialog.getByText('Reference RFQ-3').waitFor()
        await dialog.getByText('Valid until 29 Feb ' + leapYear).waitFor()
        const popup = page.waitForEvent('popup')
        await dialog.getByRole('button', { name: 'Print' }).click()
        const viewer = await popup
        await viewer.waitForURL(/^blob:/, { waitUntil: 'commit' })
        await viewer.close()
        await dialog.getByRole('button', { name: 'Close' }).click()
        const long = await api('quotations', {
          name: 'Large quotation', requestId: randomUUID(),
          address: 'Test address '.repeat(70),
          products: Array(100).fill(laptop),
        }, 201)
        await app.getByLabel('Search quotations').fill(quotationNumber(long.id))
        await choose(long.id, 'View')
        await dialog.getByText('Grand total ₹1,18,000.00').waitFor()
        const download = page.waitForEvent('download')
        await dialog.getByRole('button', { name: 'Export PDF' }).click()
        const bytes = readFileSync(await (await download).path())
        assert.ok((await PDFDocument.load(bytes)).getPageCount() > 1)
        console.log('PASS exported 100 products across multiple PDF pages and opened print viewer')
      }
      await dialog.getByRole('button', { name: 'Close' }).click()
      await app.getByLabel('Search quotations').fill(number)
      await choose(current.id, 'Edit')
      await dialog.getByRole('heading', { name: 'Edit quotation ' + number, exact: true }).waitFor()
      assert.equal(await dialog.getByLabel('Customer name').inputValue(), name)
      await dialogSearch.waitFor()
      if (width < 500) {
        await dialogSearch.fill('buyer')
        await dialog.getByRole('button', { name: /Test buyer/ }).click()
        assert.equal(await dialog.getByLabel('Customer name').inputValue(), name)
        assert.equal(await dialog.getByLabel('Address').inputValue(), 'Sample')
      }
      assert.equal(await row.getByLabel('Quantity').inputValue(), '2')
      assert.equal(await lines.last().getByRole('combobox', { name: 'Product Name' }).inputValue(), 'Router')
      await lines.last().getByLabel('Unit price').fill('30')
      await dialog.getByLabel('Subject', { exact: true }).fill('Revised equipment')
      await confirmDiscard(() => dialog.getByRole('button', { name: 'Close' }).click())
      assert.equal(await subject.inputValue(), 'Revised equipment')
      await dialog.getByText('Grand total ₹1,210.00').waitFor()
      const save = dialog.getByRole('button', { name: 'Save changes' })
      await save.click()
      await save.waitFor({ state: 'hidden' })
      if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Close' }).click()
      await page.reload()
      await app.getByLabel('Search quotations').fill(name)
      const revised = await search(name)
      assert.equal(revised.rows.length, 1)
      assert.equal(revised.rows[0].id, current.id)
      assert.equal(revised.rows[0].created, current.created)
      assert.equal(revised.rows[0].totalPaise, 121000)
      await choose(current.id, 'View')
      await dialog.getByText('Grand total ₹1,210.00').waitFor()
      await dialog.getByText('Subject Revised equipment').waitFor()
      await dialog.getByRole('button', { name: 'Close' }).click()
      await choose(current.id, 'Delete')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      assert.equal((await search(name)).rows.length, 1)
      await choose(current.id, 'Delete')
      await dialog.getByRole('button', { name: 'Delete quotation', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await app.getByLabel('Search quotations').fill(number)
      await app.getByText('No matching quotations.').waitFor()
      assert.equal((await search(name)).rows.length, 0)
      assert.deepEqual(await api('quotations/' + saved.id), saved)
      assert.deepEqual(errors, [])
      console.log('PASS quote creation, reverse pricing, multiple products, reload, View, Edit and Delete at width', width)
    } finally {
      await browser.close()
    }
  }
})

