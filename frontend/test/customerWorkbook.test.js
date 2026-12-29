import assert from 'node:assert/strict'
import test from 'node:test'
import { utils, write } from 'xlsx'
import {
  customerFields,
  displayHeading,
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

test('address mapping prefers the current heading and keeps other labels intact', () => {
  const address = importFields([]).find(field => field.key === 'address')
  assert.equal(address.label, 'Address details')
  assert.equal(displayHeading(address.label), address.label)
  assert.equal(displayHeading('Contact Person'), 'Contact Person')
  assert.equal(matchColumns(['Billing Address']).address, 0)
  assert.equal(matchColumns(['Billing Address', 'Address Details']).address, 1)
})

test('older customer sheets default to Company and keep the six manual form fields unchanged', async () => {
  const headings = [
    'S.No.',
    'Customer Name',
    'Contact Person',
    'Contact Number',
    'Email ID ',
    'G.S.T. Number',
    'Address Details',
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
  assert.equal(customerFields.length, 6)
  assert.ok(!customerFields.some(field => field.key === 'type'))
  assert.ok(importFields(rows[header]).some(field => field.key === 'type'))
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
  assert.equal(customers[0].type, 'Company')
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
    assert.equal(customers[0].type, 'Company')
    assert.equal(customers[0].address, 'Market Road')
    assert.equal(customers[0].mobile, '123456789012')
    assert.equal(customers[1].mobile, '')
    assert.deepEqual(findCustomers(customers, '123-456'), [customers[0]])
  })

  test(`preserves customer types, formatted IDs and Excel row numbers in ${extension}`, async () => {
    const sheet = utils.aoa_to_sheet([
      ['Customer directory'],
      ['Customer ID', 'Customer Type', 'Name', 'Contact Number'],
      [42, '  iNDiViDUAL  ', 'Sample', '09000'],
      [],
      ['', 'Individual'],
      ['00043', 'COMPANY', 'Sample', '09000'],
      ['', '', 'Other'],
    ])
    sheet.A3.z = '00000'
    const book = await openWorkbook(workbookFile(sheet, extension))
    const { rows, header } = book.sheet('Customers')
    const { customers, rowNumbers, errors } = prepareCustomers(rows, header, matchColumns(rows[header]))
    assert.deepEqual(errors, [])
    assert.deepEqual(rowNumbers, [3, 6, 7])
    assert.deepEqual(customers.map(row => row.customer), ['00042', '00043', ''])
    assert.deepEqual(customers.map(row => row.type), ['Individual', 'Company', 'Company'])
    assert.equal(customers[0].mobile, '09000')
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
  assert.equal(mapping.type, 3)
  assert.equal(errors.length, 2)
  assert.ok(errors.some(error => /customer type.*Company or Individual/i.test(error)))
  for (const error of errors) assert.match(error, /^Row 3 /)
})

test('type headings prefer Customer Type and support manual remapping', () => {
  for (const heading of ['Type', 'Client Type', 'Type of Customer', 'Cust. type']) {
    assert.equal(matchColumns([heading]).type, 0)
    assert.equal(matchColumns([heading, 'Customer Type']).type, 1)
  }
  assert.equal(matchColumns(['Customer_Type']).type, 0)
  const rows = [['Name', 'Billing class'], ['Sample', ' individual ']]
  const mapping = { ...matchColumns(rows[0]), type: 1 }
  assert.equal(prepareCustomers(rows, 0, mapping).customers[0].type, 'Individual')
})

test('same ID conflicts identify both rows while identical repeats and distinct IDs can proceed', () => {
  const rows = [
    ['ID', 'Name', 'Type', 'Mobile', 'WhatsApp'],
    ['001', 'Arun', 'Company', '09000', '08000'],
    [],
    ['001', 'Arun', '', '09000', '08000'],
    ['1', 'Arun', 'Individual', '09000', '08000'],
    ['', 'Arun', 'Individual', '09000', '08000'],
    ['', 'Arun', 'Company', '09000', '08000'],
  ]
  const mapping = matchColumns(rows[0])
  const valid = prepareCustomers(rows, 0, mapping)
  assert.deepEqual(valid.errors, [])
  assert.deepEqual(valid.rowNumbers, [2, 4, 5, 6, 7])
  for (const conflict of [
    ['001', 'Arun', 'Individual', '09000', '08000'],
    ['001', 'Arun', 'Company', '09000', '07000'],
  ]) {
    const { errors } = prepareCustomers([...rows, conflict], 0, mapping)
    assert.equal(errors.length, 1)
    assert.match(errors[0], /Rows 2 and 8.*customer ID/i)
  }
})

test('validates all rows up to the 5,000-customer limit and reports invalid data beyond the preview', () => {
  const rows = [
    ['Name', 'Type'],
    ...Array.from({ length: 5000 }, (_, index) => [`Customer ${index}`, index % 2 ? 'Individual' : 'Company']),
  ]
  const mapping = matchColumns(rows[0])
  const valid = prepareCustomers(rows, 0, mapping)
  assert.equal(valid.customers.length, 5000)
  assert.deepEqual(valid.errors, [])
  rows[5000][1] = 'invalid'
  assert.match(prepareCustomers(rows, 0, mapping).errors[0], /Row 5001.*customer type/i)
  rows.push(['Extra'])
  assert.ok(prepareCustomers(rows, 0, mapping).errors.some(error => /5,000/.test(error)))
})

test('rejects unreadable input and oversized sheets without truncating', async () => {
  await assert.rejects(openWorkbook(new File(['invalid'], 'broken.xlsx')))
  const sheet = utils.aoa_to_sheet([['Name']])
  utils.sheet_add_aoa(sheet, [['Last']], { origin: 'A6000' })
  const book = await openWorkbook(workbookFile(sheet, 'xlsx'))
  assert.match(book.sheet('Customers').error, /smaller sheet/)
})
