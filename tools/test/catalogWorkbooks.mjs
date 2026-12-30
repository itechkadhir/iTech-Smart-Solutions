// Exercise both historical workbook layouts without client files or a live database.
import { execFileSync } from 'node:child_process'
import { mkdtempDisposable, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils, write } from '../../frontend/node_modules/xlsx/xlsx.mjs'

await using temp = await mkdtempDisposable(join(tmpdir(), 'itech-catalog-'))
async function workbook(name, rows) {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), 'Catalog')
  const path = join(temp.path, name + '.xls')
  await writeFile(path, write(book, { bookType: 'xls', type: 'buffer' }))
  return path
}

const battery = ['UPS Battery', '85072000']
const cable = ['Cat6 Cable', '854449']
const departments = [
  ['IT', 86, [battery, cable]],
  ['Security', 11, [cable]],
  ['Electrical', 9, [battery]],
  ['Audio Video', 23, []],
  ['Office', 9, []],
  ['Retail', 8, []],
]
const rows = [['Product Name', 'HSN Code']]
for (const [department, count, shared] of departments) {
  rows.push(['Department - ' + department], ['Computers'], ...shared)
  for (let i = shared.length; i < count; i++) {
    rows.push([department + ' item ' + i, String(810000 + i)])
  }
}
const products = await workbook('products', rows)
rows.push(['Retail accessory', '850100'])
for (const [department, count, name] of [
  ['Security', 14, 'Wiring'],
  ['Electrical', 13, 'Wiring'],
  ['Audio Video', 13, 'wiring'],
]) {
  rows.push(['Department - ' + department], ['Services', 'SAC Code'], [name, '995461'])
  for (let i = 1; i < count; i++) {
    rows.push(['Installation ' + i, i === 1 ? '9987' : String(990000 + i)])
  }
}
const mixed = await workbook('mixed', rows)

const env = { ...process.env, ITECH_CATALOG_TEST: products, ITECH_SERVICE_TEST: mixed }
delete env.ITECH_CATALOG_SCREEN
delete env.ITECH_SERVICE_SCREEN
for (const suite of ['productImport', 'serviceCatalog']) {
  execFileSync(process.execPath, ['test/' + suite + '.mjs'], { env, stdio: 'inherit', windowsHide: true })
}
