import assert from 'node:assert/strict'
import test from 'node:test'
import { utils, write } from 'xlsx'
import {
  importFields,
  matchColumns,
  openWorkbook,
  prepareCustomers,
} from '../src/customerWorkbook.js'
import { findCustomers } from '../src/customers.js'

function workbookFile(sheet, extension) {
  const book = utils.book_new()
  utils.book_append_sheet(book, sheet, 'Customers')
  const bytes = write(book, { type: 'array', bookType: extension })
  return new File([bytes], 'customers.' + extension)
}

test('customer import permits formatted numbers and extensions and identifies invalid rows', () => {
  const rows = [
    ['Name', 'Mobile'], ['Blank', ''], ['Short', '0012'], ['Intl', '+91 (123) 456-78 ext. 90'],
    ['Local', '555.1234 x12'], ['Long', '1'.repeat(50)], ['Letters', 'alphabet'],
    ['Missing base', 'ext. 123'], ['Missing digits', '+()'], ['Incomplete', '123 ext'],
  ]
  const { errors } = prepareCustomers(rows, 0, matchColumns(rows[0]))
  assert.deepEqual(errors, [7, 8, 9, 10].map(n => 'Row ' + n + ' has an invalid contact number.'))
})

test('customer register maps six details and assigns serial numbers separately', async () => {
  const headings = [
    'S.No.',
    'Customer Name',
    'Contact Person',
    'Contact Number',
    'Email ID ',
    'G.S.T. Number',
    'Contact Details',
  ]
  const sheet = utils.aoa_to_sheet([
    ['Directory'],
    [],
    headings,
    [1, 'Example', '', '00123', '', 'SampleGST', 'West Road'],
  ])
  const book = await openWorkbook(workbookFile(sheet, 'xlsx'))
  const { rows, header } = book.sheet('Customers')
  const mapping = matchColumns(rows[header])
  assert.equal(header, 2)
  assert.equal(importFields(rows[header]).length, 6)
  assert.deepEqual(mapping, {
    name: 1,
    contact: 2,
    mobile: 3,
    email: 4,
    gst: 5,
    address: 6,
  })
  const { customers, errors } = prepareCustomers(rows, header, mapping)
  assert.deepEqual(errors, [])
  assert.ok(!Object.hasOwn(customers[0], 'type'))
  assert.equal(customers[0].address, 'West Road')
  assert.equal(customers[0].customer, '')
  assert.equal(findCustomers(customers, 'samplegst').length, 1)
})

for (const extension of ['xls', 'xlsx']) {
  test(`reads ${extension} headers, formatted IDs and partial rows`, async () => {
    const sheet = utils.aoa_to_sheet([
      ['Customer directory'],
      ['Company name', 'Customer code', 'Phone No.', 'Locality'],
      ['Example', 42, 123456789012, 'Market Road'],
      [],
      ['Another'],
    ])
    sheet.B3.z = '00000'
    const book = await openWorkbook(workbookFile(sheet, extension))
    const { rows, header } = book.sheet('Customers')
    assert.equal(header, 1)
    assert.ok(!importFields(rows[header]).some(field => field.key === 'customer'))
    const mapping = matchColumns(rows[header])
    mapping.address = 3
    const { customers, errors } = prepareCustomers(rows, header, mapping)
    assert.deepEqual(errors, [])
    assert.equal(customers.length, 2)
    assert.equal(customers[0].customer, '00042')
    assert.ok(!Object.hasOwn(customers[0], 'type'))
    assert.equal(customers[0].address, 'Market Road')
    assert.equal(customers[0].mobile, '123456789012')
    assert.equal(customers[1].mobile, '')
    assert.deepEqual(findCustomers(customers, '123-456'), [customers[0]])
  })
}

test('prefers exact headings and reports the original Excel row', () => {
  const rows = [
    ['Name', 'Customer Name', 'E-mail', 'Customer Type'],
    [],
    ['Other', 'Example', 'invalid', 'unknown'],
  ]
  const mapping = matchColumns(rows[0])
  assert.equal(mapping.name, 1)
  const { errors } = prepareCustomers(rows, 0, mapping)
  assert.ok(!Object.hasOwn(mapping, 'type'))
  assert.equal(errors.length, 1)
  for (const error of errors) assert.match(error, /^Row 3 /)
})

test('rejects unreadable input and oversized sheets without truncating', async () => {
  await assert.rejects(openWorkbook(new File(['invalid'], 'broken.xlsx')))
  const sheet = utils.aoa_to_sheet([['Name']])
  utils.sheet_add_aoa(sheet, [['Last']], { origin: 'A6000' })
  const book = await openWorkbook(workbookFile(sheet, 'xlsx'))
  assert.match(book.sheet('Customers').error, /smaller sheet/)
})
