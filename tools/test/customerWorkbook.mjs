import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { utils, write } from '../../frontend/node_modules/xlsx/xlsx.mjs'
import { stage } from './stage.mjs'

const headings = ['Customer ID', 'Customer name', 'Customer Type', 'Mobile']
function workbook(rows, format = 'xlsx', headers = headings) {
  const sheet = utils.aoa_to_sheet([['Import sample'], [], headers, ...rows])
  for (const [index, row] of rows.entries()) {
    if (typeof row[0] === 'number') sheet['A' + (index + 4)].z = '00000'
  }
  const book = utils.book_new()
  utils.book_append_sheet(book, sheet, 'Customers')
  return {
    name: 'sample.' + format,
    mimeType: 'application/octet-stream',
    buffer: write(book, { bookType: format, type: 'buffer' }),
  }
}

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  const records = async () => (await admin.query('SELECT * FROM customers ORDER BY serial'))[0]
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(origin + '/#customer-register')
    const dialog = page.getByRole('dialog', { name: 'Import customers' })
    const preview = dialog.getByRole('region', { name: 'Customer preview' })
    const submit = dialog.locator('.import-save')
    const alert = dialog.getByRole('alert')
    async function open(file) {
      await page.getByRole('button', { name: 'Import Excel' }).click()
      await dialog.locator('input[type=file]').setInputFiles(file)
      await submit.waitFor()
    }
    async function importRows(count, skipped) {
      await submit.click()
      await page.getByText('Imported ' + count + '. Skipped ' + skipped + ' duplicate' +
        (skipped === 1 ? '' : 's') + '.', { exact: true }).waitFor()
    }

    const rows = [
      ['', 'Arun', ' individual ', '9000000001'],
      [],
      ['', 'Arun', 'COMPANY', '9000000001'],
      [127, 'Asha', 'Individual', '9000000002'],
      ['00078', 'Default', '', '9000000003'],
      ['', 'Arun', 'Individual', '9000000001'],
    ]
    for (const format of ['xls', 'xlsx']) {
      await open(workbook(rows, format))
      const mappedType = dialog.locator('.import-mapping label').filter({ hasText: /^Customer type/ })
      assert.equal(await mappedType.locator('select').inputValue(), '2')
      const labels = await preview.locator('th').allTextContents()
      assert.ok(!labels.includes('Customer ID'))
      const column = labels.indexOf('Customer type') + 1
      assert.ok(column > 0)
      assert.deepEqual(await preview.locator('td:nth-child(' + column + ')').allTextContents(),
        ['Individual', 'Company', 'Individual', 'Company', 'Individual'])
      for (const width of [390, 1366]) {
        await page.setViewportSize({ width, height: 800 })
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth))
      }
      await importRows(...(format === 'xls' ? [4, 1] : [0, 5]))
      const saved = await records()
      assert.deepEqual(saved.map(row => [row.name, row.type]), [
        ['Arun', 'Individual'], ['Arun', 'Company'], ['Asha', 'Individual'], ['Default', 'Company'],
      ])
      assert.notEqual(saved[0].customer, saved[1].customer)
      assert.deepEqual(saved.slice(2).map(row => row.customer), ['00127', '00078'])
    }
    await open(workbook([['00079', 'Earlier format']], 'xls', headings.slice(0, 2)))
    await importRows(1, 0)
    const before = await records()
    assert.equal(before.at(-1).type, 'Company')
    console.log('PASS customer .xls and .xlsx previews, types, leading zeros, replay and missing type')

    const valid = ['00080', 'New customer', 'Company']
    for (const [row, pattern] of [
      [['00081', 'Invalid', 'Vendor'], /row 7\b.*type/i],
      [['00080', 'Conflict', 'Individual'], /\b4\b.*\b7\b|\b7\b.*\b4\b/],
    ]) {
      await open(workbook([valid, [], [], row]))
      assert.match(await alert.innerText(), pattern)
      assert.ok(await submit.isDisabled())
      await dialog.getByRole('button', { name: 'Close' }).click()
    }
    await open(workbook([valid, [], [], [127, 'Asha', 'Company', '9000000002']]))
    await submit.click()
    assert.match(await alert.innerText(), /row 7\b/i)
    assert.deepEqual(await records(), before)
    console.log('PASS original Excel row numbers, invalid type, same-file and stored ID conflicts, no partial writes')
  } finally {
    await browser.close()
  }
})
