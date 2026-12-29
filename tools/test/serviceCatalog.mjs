import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { checkImportPreview } from './checkImportPreview.mjs'
import { readProducts, serviceRows } from '../../frontend/src/productWorkbook.js'

const path = process.env.ITECH_SERVICE_TEST
assert.ok(path, 'Set ITECH_SERVICE_TEST to the mixed HSN and SAC workbook.')
const book = await readProducts(new File([readFileSync(path)], 'services.xls'))
const services = book.sheet(book.names[0], 'services')
assert.equal(services.length, 40)
assert.equal(book.sheet(book.names[0]).length, 147)
assert.equal(services.filter(s => s.classificationCode === '9987').length, 3)
const flat = ['Service name', 'Department', 'SAC code']
assert.equal(serviceRows([flat, ['Example', 'IT', '000001']])[0].classificationCode, '000001')
assert.throws(() => serviceRows([flat, ['Example', 'IT', '123']]), /Row 2/)

await stage(async ({ admin, host, serve, hostPool }) => {
  const { origin } = await serve(() => host.before(hostPool))
  const products = async () => (await (await fetch(origin + '/api/products?view=master')).json()).products
  const original = await products()
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1536, height: 1060 } })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const main = page.locator('.product-master')
    const button = name => main.getByRole('button', { name, exact: true })
    const tab = name => main.getByRole('tab', { name })
    const menu = async (name, action) => {
      await button('Actions for ' + name).click()
      await main.getByRole('menuitem', { name: action, exact: true }).click()
    }
    const upload = async () => {
      await button('Import Excel').click()
      await main.locator('input[type=file]').setInputFiles(path)
      await main.locator('.master-preview tbody tr').nth(39).waitFor()
    }
    await page.goto(origin + '/#master-data')
    await tab(/Services 0/).click()
    await upload()
    await checkImportPreview(page, 'services', services)
    assert.equal((await admin.query('SELECT COUNT(*) n FROM service_catalog'))[0][0].n, 0)
    await button('Confirm import').click()
    await tab(/Services 40/).waitFor()
    await button('Dismiss').click()
    await upload()
    assert.equal(await main.locator('[data-result="Unchanged"]').count(), services.length)
    assert.ok(await button('Confirm import').isDisabled())
    await button('Cancel').click()
    await page.reload()
    await tab(/Services 40/).click()
    await main.getByText('Showing 1–10 of 40 services').waitFor()
    if (process.env.ITECH_SERVICE_SCREEN) await page.screenshot({path: process.env.ITECH_SERVICE_SCREEN})
    await button('Page 4').click()
    await main.getByText('Showing 31–40 of 40 services').waitFor()
    const search = main.getByLabel('Search services')
    await search.fill('995461')
    for (const name of ['Wiring · Security', 'Wiring · Electrical', 'wiring · Audio Video']) {
      await button('Actions for ' + name).waitFor()
    }
    await search.fill('wiring')
    await main.getByText('Showing 1–3 of 3 services').waitFor()
    const filter = main.getByLabel('Filter by department')
    await filter.selectOption('Electrical')
    await main.getByText('Showing 1–1 of 1 service').waitFor()
    await menu('Wiring · Electrical', 'View Service')
    assert.deepEqual(await main.locator('dialog dd').allTextContents(), ['Electrical', 'SAC', '995461'])
    await button('Close').click()
    await filter.selectOption('')
    await search.fill('')
    await main.locator('.master-record').nth(9).waitFor()
    for (const width of [1440, 1180, 940, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      for (const layout of ['Grid view', 'List view']) {
        await button(layout).click()
        const overflow = await main.evaluate(el => [el, ...el.querySelectorAll('.master-record,.ticket-search-bar,.history-title,.master-tabs,.record-tools,.ticket-columns')]
          .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className))
        assert.deepEqual(overflow, [], layout + ' at ' + width)
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    const form = main.locator('dialog.master-dialog')
    await button('Add Service').click()
    await form.locator('[name=name]').fill('Wiring')
    await form.locator('[name=department]').fill('IT')
    await form.locator('[name=classificationCode]').fill('001234')
    await button('Add service').click()
    await tab(/Services 41/).waitFor()
    await menu('Wiring · IT', 'Edit')
    assert.equal(await form.locator('[name=classificationCode]').inputValue(), '001234')
    await form.locator('[name=department]').fill('Security')
    await button('Save changes').click()
    await form.getByText(/already exists/).waitFor()
    await form.locator('[name=department]').fill('Retail')
    await button('Save changes').click()
    await menu('Wiring · Retail', 'Archive')
    await button('Archive service').click()
    await tab(/Services 40/).waitFor()
    await tab(/Products/).click()
    await button('Add Product').waitFor()
    assert.deepEqual(await products(), original)
    const [saved] = await admin.query('SELECT name, department, classificationCode, classificationType FROM service_catalog WHERE deletedAt IS NULL ORDER BY displayOrder')
    assert.deepEqual(saved, services.map(({ name, department, classificationCode, classificationType }) =>
      ({ name, department, classificationCode, classificationType })))
    assert.deepEqual(errors, [])
    console.log('PASS service import, reimport, counts, pagination, search, filters, layouts, conflicts, actions and product isolation')
  } finally {
    await browser.close()
  }
})
