import { stage } from './stage.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { readProducts, productRows } from '../../frontend/src/productWorkbook.js'
import { migrateProducts } from '../../backend/products/migration.js'

const path = process.env.ITECH_CATALOG_TEST
assert.ok(path, 'Set ITECH_CATALOG_TEST to the department-based HSN workbook.')
const book = await readProducts(new File([readFileSync(path)], 'products.xls'))
const products = book.sheet(book.names[0])
assert.equal(products.length, 146)
assert.deepEqual(Object.values(Object.groupBy(products, p => p.department)).map(group => group.length),
  [86, 11, 9, 23, 9, 8])
assert.equal(new Set(products.map(p => p.name)).size, 144)
assert.equal(productRows([['Product name','Department','Group','SAC Code'],['Demo','IT','','000001']])[0].classificationCode,'000001')
assert.throws(() => productRows([['Product name','HSN Code'],['Department - IT',''],['Demo','']]), /Row 3/)

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  // Recreate the old name-only key before exercising the migration.
  await admin.query('ALTER TABLE products DROP INDEX product_department, DROP COLUMN department, DROP COLUMN productGroup, ADD UNIQUE KEY name (name)')
  await admin.query('UPDATE products SET deletedAt=UTC_TIMESTAMP(6)')
  const archived = async () => (await admin.query('SELECT id, name, updatedAt, deletedAt FROM products WHERE deletedAt IS NOT NULL ORDER BY id'))[0]
  const original = await archived()
  await migrateProducts(admin)
  const { origin } = await serve(() => host.before(hostPool))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(origin + '/#master-data')
    const main = page.locator('.product-master')
    const button = name => main.getByRole('button', { name, exact: true })
    const menu = async (name, action) => {
      await button('Actions for ' + name).click()
      await main.getByRole('menuitem', { name: action, exact: true }).click()
    }
    const upload = async () => {
      await button('Import Excel').click()
      await main.locator('input[type=file]').setInputFiles(path)
      await main.locator('.master-preview tbody tr').nth(145).waitFor()
    }
    await upload()
    assert.equal((await archived()).length, original.length)
    await button('Confirm import').click()
    await main.getByText(/Imported 146 products/).waitFor()
    await button('Dismiss').click()
    await main.locator('.master-record').nth(9).waitFor()
    await migrateProducts(admin)
    assert.deepEqual(await archived(), original)
    const catalog = async () => (await (await fetch(origin + '/api/products')).json()).products
    const loaded = await catalog()
    assert.equal(loaded.length, 146)
    for (const name of ['UPS Battery','Cat6 Cable']) {
      assert.equal(new Set(loaded.filter(p => p.name === name).map(p => p.department)).size, 2)
    }
    const check = async body => fetch(origin + '/api/products/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const conflict = [products[0], { ...products[0], classificationCode: '0000' }]
    const preview = await (await check({ products: conflict })).json()
    assert.deepEqual(preview.statuses, ['Unchanged', 'Conflict'])
    assert.equal((await check({ products: conflict, confirm: preview.version })).status, 409)
    assert.equal((await check({ products: [products[0]], confirm: preview.version })).status, 409)
    await upload()
    assert.ok(await button('Confirm import').isDisabled())
    await button('Cancel').click()
    console.log('PASS legacy migration, Excel preview, 146 distinct department records, archived rows and reimport')
    const search = main.getByLabel('Search products')
    await search.fill('85072000')
    await button('Actions for UPS Battery · Electrical').waitFor()
    await button('Actions for UPS Battery · IT').waitFor()
    const filter = main.getByLabel('Filter by department')
    await filter.selectOption('IT')
    await main.getByText('Showing 1–1 of 1 product').waitFor()
    await menu('UPS Battery · IT', 'View Product')
    await main.getByText('HSN 85072000', { exact: true }).waitFor()
    await button('Close').click()
    await filter.selectOption('')
    await search.fill('')
    await main.locator('.master-record').nth(9).waitFor()
    for (const width of [1440, 1180, 920, 768, 390, 320]) {
      await page.setViewportSize({width, height:900})
      for (const layout of ['Grid view','List view']) {
        await button(layout).click()
        assert.ok(await main.evaluate(el => [el, ...el.querySelectorAll('.master-record,.ticket-search-bar,.record-tools,.ticket-columns')]
          .every(node => node.scrollWidth <= node.clientWidth + 1)), layout + ' overflow ' + width)
      }
    }
    await page.setViewportSize({width:1440,height:940})
    if (process.env.ITECH_CATALOG_SCREEN) await page.screenshot({ path: process.env.ITECH_CATALOG_SCREEN })
    await button('Add Product').click()
    const form = main.locator('dialog.master-dialog')
    await form.locator('[name=name]').fill('Sample')
    await form.locator('[name=department]').fill('IT')
    await form.locator('[name=classificationType]').selectOption('SAC')
    await form.locator('[name=classificationCode]').fill('001234')
    await button('Save changes').click()
    await menu('Sample · IT', 'Edit')
    assert.equal(await form.locator('[name=classificationCode]').inputValue(), '001234')
    await form.locator('[name=department]').fill('Retail')
    await button('Save changes').click()
    await menu('Sample · Retail', 'Archive')
    await button('Archive product').click()
    await main.locator('dialog.delete-customer').waitFor({state:'detached'})
    assert.deepEqual(await catalog(), loaded)
    await page.goto(origin + '/#quotation')
    await page.getByRole('button', { name: 'New Quotation', exact: true }).click()
    const picker = page.getByRole('combobox', { name: 'Product name', exact: true }).first()
    await picker.fill('Cat6 Cable')
    for (const department of ['IT','Security']) {
      await page.getByRole('option', { name: 'Cat6 Cable · ' + department, exact: true }).waitFor()
    }
    await page.getByRole('option', { name: 'Cat6 Cable · IT', exact: true }).click()
    assert.equal(await picker.inputValue(), 'Cat6 Cable')
    assert.deepEqual(errors, [])
    console.log('PASS department and code filtering, layout, view, add, edit and archive')
  } finally {
    await browser.close()
  }
})
