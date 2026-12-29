import { openWorkbook } from './customerWorkbook.js'

const groups = new Map([
  ['computers', 'Computers'],
  ['printers and copiers', 'Printers and Copiers'],
  ['server', 'Server'],
  ['netwokring products', 'Networking Products'],
  ['networking products', 'Networking Products'],
])

// Support the client's section headings as well as flat department/group columns.
export function productRows(rows) {
  const normalized = value => value.trim().toLowerCase().replace(/\s+/g, ' ')
  const header = rows.findIndex(row => row.some(cell => normalized(cell) === 'product name'))
  if (header < 0) throw Error('Select a sheet with a Product Name column.')
  const titles = rows[header].map(normalized)
  const nameColumn = titles.indexOf('product name')
  const codeColumn = titles.findIndex(title => /^(hsn|sac|hsn\s*\/\s*sac) code$/.test(title))
  if (codeColumn < 0) throw Error('The HSN or SAC code column is missing.')
  const deptColumn = titles.indexOf('department')
  const groupColumn = titles.indexOf('group')
  const typeColumn = titles.indexOf('code type')
  const products = []
  const errors = []
  let department = ''
  let productGroup = ''
  for (let i = header + 1; i < rows.length; i++) {
    const row = rows[i]
    if (!row.some(Boolean)) continue
    const name = row[nameColumn]
    const code = row[codeColumn]
    const section = name.match(/^department\s*[-–:]\s*(.+)$/i)
    if (deptColumn < 0 && !code && section) {
      department = section[1].trim()
      productGroup = ''
      continue
    }
    if (deptColumn < 0 && !code && department && groups.has(normalized(name))) {
      productGroup = groups.get(normalized(name))
      continue
    }
    const dept = row[deptColumn] ?? department
    const group = row[groupColumn] ?? productGroup
    const type = row[typeColumn]?.toUpperCase() || (titles[codeColumn] === 'hsn code' ? 'HSN'
      : titles[codeColumn] === 'sac code' ? 'SAC' : '')
    let issue
    if (!dept || !name) issue = 'Missing department or product name.'
    else if (!['HSN', 'SAC'].includes(type)) issue = 'Specify HSN or SAC in Code type.'
    else if (!/^\d{4}(\d{2}){0,2}$/.test(code)) issue = 'Expected a code of 4, 6 or 8 digits.'
    else if (dept.length > 100 || group.length > 100 || name.length > 255) issue = 'Name, department or group is too long.'
    if (issue) errors.push('Row ' + (i + 1) + ' — ' + issue)
    products.push({ row: i + 1, department: dept, productGroup: group, name,
      classificationType: type, classificationCode: code })
  }
  if (errors.length) throw Error(errors.slice(0, 5).join(' ') + (errors.length > 5 ? ' More rows need review.' : ''))
  if (!products.length) throw Error('No products found in this sheet.')
  return products
}

export async function readProducts(file, library) {
  const book = await openWorkbook(file, library)
  return {
    names: book.names,
    sheet(name) {
      const { rows, error } = book.sheet(name)
      if (error) throw Error('Choose a smaller sheet with up to 5,000 products and 256 columns.')
      return productRows(rows)
    },
  }
}
