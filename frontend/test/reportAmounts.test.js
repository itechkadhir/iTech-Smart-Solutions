import assert from 'node:assert/strict'
import test from 'node:test'
import { reportAmounts } from '../src/reportAmounts.js'
import { reportDefinition } from '../src/reportDefinition.js'
import { newReportProduct, reportPricing, pricedAmounts, priceValue, selectTax, unitAmounts } from '../src/reportPricing.js'

test('PDF separates address and contact information without a customer GST row', () => {
  const report = { date: '2026-12-25', charges: '1200' }
  for (const type of ['Individual', 'Company']) {
    const contact = type === 'Company' ? 'Office contact' : ''
    const ticket = { type, address: 'West Road', contact, email: 'test@example.com', gst: 'TEST-GST' }
    const pdf = reportDefinition(ticket, report, pricedAmounts(report), '', [])
    const rows = pdf.content[3].table.body
    assert.deepEqual(rows.slice(1,6).map(row=>row[0].text), ['Address','Contact Person','Contact Number','WhatsApp Number','Email ID'])
    assert.equal(rows[1][2].text, 'West Road')
    assert.equal(rows[2][2].text, contact || '—')
    assert.equal(rows[5][2].text, ticket.email)
    assert.ok(!JSON.stringify(rows).includes(ticket.gst))
  }
})

test('PDF omits category subtitles without changing saved names or custom lines', () => {
  const line = { id: 1, product: 'Laptop', categoryName: 'Computers', brand: 'Dell', quantity: 1 }
  const printer = { id: 2, product: 'Printer', categoryName: 'Peripherals', quantity: 1 }
  const ticket = { products: [line, printer] }
  const pricing = reportPricing({}, ticket.products)
  pricing.products[0].name = 'Laptop Dell\nComputers'
  pricing.extraProducts = [{ ...newReportProduct(1), name: 'Computers cable' }]
  const product = 'Laptop\r\nComputers\nPrinter\nPeripherals\nKeep this note'
  const report = { date: '2026-12-25', product, pricing }
  const pdf = reportDefinition(ticket, report, pricedAmounts(report), '', [])
  const details = pdf.content[3].table.body
  const rows = pdf.content[4].table.body
  const description = details.find(row => row[0].text === 'Service Product Description')
  assert.equal(description[2].text, 'Laptop\nPrinter\nKeep this note')
  assert.equal(rows[1][0].text, 'Laptop Dell')
  assert.equal(rows[2][0].text, 'Printer')
  assert.equal(rows[3][0].text, 'Computers cable')
  assert.equal(pricing.products[0].name, 'Laptop Dell\nComputers')
})

test('GST is added to both totals only when selected', () => {
  assert.deepEqual(reportAmounts('1200', true), {
    base: '₹1,200.00',
    gst: '₹216.00',
    total: '₹1,416.00',
    words: 'One Thousand Four Hundred Sixteen Rupees Only',
  })

  const untaxed = reportAmounts('1200', false)
  assert.equal(untaxed.gst, '')
  assert.equal(untaxed.total, untaxed.base)
  assert.equal(untaxed.words, 'One Thousand Two Hundred Rupees Only')
})

test('GST rounds once to the nearest paise', () => {
  assert.equal(reportAmounts('0.25', true).total, '₹0.30')
  assert.equal(reportAmounts('0.24', true).total, '₹0.28')
  assert.equal(reportAmounts('0.85', true).words, 'One Rupee Only')
  assert.equal(
    reportAmounts('100.01', true).words,
    'One Hundred Eighteen Rupees and One Paisa Only',
  )
})

test('report amounts follow Indian digit grouping', () => {
  const amount = reportAmounts('12345678.90', false)
  assert.equal(amount.total, '₹1,23,45,678.90')
  assert.equal(
    amount.words,
    'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Ninety Paise Only',
  )
})

test('blank charges are optional and distinct from zero or invalid amounts', () => {
  assert.equal(reportAmounts('', true).total, '')
  assert.equal(reportAmounts('0', false).words, 'Zero Rupees Only')
  for (const invalid of ['-1', '0.005', 'abc', '1e3', '999999999999999999']) {
    assert.equal(reportAmounts(invalid, true), null)
  }
})

test('advances reduce the balance only after GST is rounded', () => {
  const taxed = reportAmounts('1000', true, '300.25')
  assert.equal(taxed.gst, '₹180.00')
  assert.equal(taxed.total, '₹1,180.00')
  assert.equal(taxed.advance, '₹300.25')
  assert.equal(taxed.balance, '₹879.75')
  assert.equal(taxed.words, reportAmounts('1000', true).words)
  assert.equal(reportAmounts('1000', false, '300.25').balance, '₹699.75')
  assert.equal(reportAmounts('0.25', true, '0.29').balance, '₹0.01')
  assert.equal(reportAmounts('100', true, '118.00').balance, '₹0.00')
  assert.equal(reportAmounts('100', false, '0.00').balance, '₹100.00')
  assert.deepEqual(reportAmounts('100', true, null), reportAmounts('100', true))
  assert.equal(reportAmounts('', true, '35.25').advance, '₹35.25')
  assert.equal(reportAmounts('', true, '35.25').balance, undefined)
})

test('report PDF keeps the total and shows the advance and signed balance separately', () => {
  const report = { date: '2026-12-21', recommendation: 'Check wiring' }
  function fields(advance) {
    const amounts = reportAmounts('100', true, advance)
    const pdf = reportDefinition({}, report, amounts, '', [])
    const rows = pdf.content.find(item => item.table).table.body
    return Object.fromEntries(rows.map(([label, , value]) => [
      label.text,
      Array.isArray(value.text) ? value.text.map(part => part.text ?? part).join('') : value.text,
    ]))
  }
  const rows = fields('120.50')
  assert.equal(rows["Engineer’s Recommendation"], 'Check wiring')
  assert.ok(rows['Service Charges'].endsWith('= ₹118.00'))
  assert.equal(rows['Advance Amount'], '₹120.50')
  assert.equal(rows['Balance Amount'], '-₹2.50')
  assert.ok(!('Advance Amount' in fields(null)))
  assert.ok(!('Balance Amount' in fields(null)))
})

test('prices work in both directions, including previously saved 1.18 percent rates', () => {
  const { service } = reportPricing({ charges: '1000' })
  for (const [rates, gross] of [
    [{ sgst: 9 }, '1090.00'],
    [{ sgst: 18 }, '1180.00'],
    [{ cgst: 18 }, '1180.00'],
    [{ sgst: 9, cgst: 9 }, '1180.00'],
    [{ tax118: true }, '1011.80'],
  ]) {
    const line = { ...service, ...rates }
    assert.equal(priceValue(line, true), gross)
    assert.equal(priceValue({ ...line, price: gross, inclusive: true }, false), '1000.00')
  }
  const reverse = unitAmounts({ ...service, inclusive: true, sgst: 9, cgst: 9, price: '0.03' })
  assert.equal(reverse.total, 3)
  assert.equal(reverse.base + reverse.taxes.reduce((sum, [, tax]) => sum + tax, 0), 3)
})

test('old reports retain their total and split the tax without rounding it twice', () => {
  const legacy = { charges: '0.25', includeGST: true }
  const amounts = pricedAmounts(legacy)
  assert.equal(amounts.total, '₹0.30')
  assert.deepEqual(amounts.taxes, [['SGST (9%)', '₹0.03'], ['CGST (9%)', '₹0.02']])
  const { service } = reportPricing(legacy)
  assert.equal(selectTax(service, 'cgst', 18).sgst, 0)
  assert.equal(selectTax(service, 'sgst', 18).cgst, 0)
  const previous = { ...service, sgst: 0, cgst: 0, tax118: true }
  assert.equal(selectTax(previous, 'sgst', 9).tax118, false)
  assert.equal(selectTax(previous, 'cgst', 0).tax118, false)
})

test('mixed products and service use their own rates, then subtract the advance once', () => {
  const pricing = reportPricing({ charges: '500' }, [
    { id: 4, product: 'Printer', quantity: 2 },
    { id: 7, product: 'Router', quantity: 1 },
  ])
  pricing.service.sgst = 9
  pricing.service.cgst = 9
  Object.assign(pricing.products[0], { price: '118', inclusive: true, sgst: 18 })
  Object.assign(pricing.products[1], { price: '100', tax118: true })
  const amounts = pricedAmounts({ pricing }, '100')
  assert.equal(amounts.base, '₹800.00')
  assert.equal(amounts.total, '₹927.18')
  assert.equal(amounts.balance, '₹827.18')
  assert.equal(amounts.lines[1].total, '₹236.00')
  const pdf = reportDefinition({}, { date: '2026-12-21', pricing }, amounts, '', [])
  const [, products, table] = pdf.content.filter(item => item.table).map(item => item.table)
  assert.deepEqual(productCells(products), [
    ['Product Name', 'Quantity', 'Unit Price', 'SGST (9%, 18%)', 'CGST (9%)', 'Total Amount'],
    ['Printer', '2', '₹100.00', '18%\n₹36.00', '—', '₹236.00'],
    ['Router\nTax (1.18%)', '1', '₹100.00', '—', '—', '₹101.18'],
    ['Service charge', '1', '₹500.00', '9%\n₹45.00', '₹45.00', '₹590.00'],
  ])
  const labels = table.body.map(row => row[0].text)
  assert.deepEqual(labels, [
    'Total Amount', 'Amount in Words', 'Advance Amount', 'Balance Amount', 'Service Engineer Name',
  ])
  assert.equal(table.body[1][2].text, amounts.words)
  const snapshot = reportDefinition({}, { date: '2026-12-21' }, amounts, '', [])
  const rows = snapshot.content.find(item => item.table).table.body
  assert.ok(rows.some(([label]) => label.text === 'Before Tax'))
  const breakdown = rows.find(([label]) => label.text === 'Tax')[2].text.join('')
  for (const label of ['SGST (18%)', 'CGST (9%)', 'Tax (1.18%)']) {
    assert.ok(breakdown.includes(label))
  }
})

test('report additions appear in the PDF and customer review without ticket products', () => {
  const pricing = reportPricing({ charges: '100' })
  pricing.extraProducts = [
    { ...newReportProduct(1), name: 'UPS', quantity: 2, price: '118', inclusive: true, sgst: 9, cgst: 9 },
    { ...newReportProduct(2), name: 'Custom cable' },
  ]
  const report = { date: '2026-12-21', pricing }
  const amounts = pricedAmounts(report, '36')
  assert.equal(amounts.total, '₹336.00')
  assert.equal(amounts.balance, '₹300.00')
  assert.deepEqual(amounts.lines.map(line => line.name), ['Service charge', 'UPS', 'Custom cable'])
  const pdf = reportDefinition({}, report, amounts, '', [])
  const table = pdf.content.filter(item => item.table)[1].table
  assert.deepEqual(productCells(table), [
    ['Product Name', 'Quantity', 'Unit Price', 'SGST (9%)', 'CGST (9%)', 'Total Amount'],
    ['UPS', '2', '₹100.00', '₹18.00', '₹18.00', '₹236.00'],
    ['Custom cable', '1', '—', '—', '—', '—'],
    ['Service charge', '1', '₹100.00', '—', '—', '₹100.00'],
  ])
})

function productCells(table) {
  return table.body.map(row => row.map(({ text }) =>
    Array.isArray(text) ? text.map(part => part.text ?? part).join('') : text,
  ))
}

test('PDF shows each product once with quantity-adjusted taxes, even without a service charge', () => {
  const pricing = reportPricing({ charges: '' }, [
    { id: 1, product: 'Adapter', quantity: 3 },
    { id: 2, product: 'Cable', quantity: 2 },
    { id: 3, product: 'Switch', quantity: 1 },
    { id: 4, product: 'Case', quantity: 1 },
  ])
  Object.assign(pricing.products[0], { price: '0.25', sgst: 9, cgst: 9 })
  Object.assign(pricing.products[1], { price: '100', cgst: 18 })
  pricing.products[2].price = '0'
  const report = { date: '2026-12-21', pricing }
  const pdf = reportDefinition({}, report, pricedAmounts(report), '', [])
  const [, products, summary] = pdf.content.filter(item => item.table).map(item => item.table)
  assert.equal(products.headerRows, 1)
  assert.deepEqual(productCells(products), [
    ['Product Name', 'Quantity', 'Unit Price', 'SGST (9%)', 'CGST (9%, 18%)', 'Total Amount'],
    ['Adapter', '3', '₹0.25', '₹0.09', '9%\n₹0.06', '₹0.90'],
    ['Cable', '2', '₹100.00', '—', '18%\n₹36.00', '₹236.00'],
    ['Switch', '1', '₹0.00', '—', '—', '₹0.00'],
    ['Case', '1', '—', '—', '—', '—'],
  ])
  assert.equal(summary.body[0][0].text, 'Total Amount')
  assert.equal(summary.body[1][0].text, 'Amount in Words')
})

test('PDF includes a service-only charge with inclusive pricing or an explicit zero', () => {
  const pricing = reportPricing({ charges: '118' })
  const report = { date: '2026-12-21', pricing }
  Object.assign(pricing.service, { inclusive: true, cgst: 18 })
  function serviceRow() {
    const pdf = reportDefinition({}, report, pricedAmounts(report), '', [])
    const row = pdf.content[3].table.body.find(([key]) => key.text === 'Service Charges')
    return row[2].text.map(part => part.text ?? part).join('')
  }
  assert.equal(serviceRow(), '₹100.00 + 18% GST (₹18.00) = ₹118.00')
  Object.assign(pricing.service, { price: '0', cgst: 0 })
  assert.equal(serviceRow(), '₹0.00')
})

test('PDF shows feedback above separate signatures, applies only the chosen seal, and prints actual call status', () => {
  const ink = { name: 'Test', signedAt: '2026-12-28 06:02:00 UTC', strokes: [[[1, 2], [50, 18]]] }
  for (const rating of [1,2,3,4,5,undefined,0,6]) {
    const report = { serial:'iTSS127', date:'2026-12-28', time:'11:30', charges:'500', rating, callStatus:'Completed' }
    const ticket = {id:'iTSS2026-2027/0001SE'}
    const pdf = reportDefinition(ticket, report, pricedAmounts(report), '', [], ink, {...ink,sealed:true})
    assert.equal(pdf.defaultStyle.color,'black')
    assert.ok(JSON.stringify(pdf.content[2]).includes(ticket.id))
    assert.ok(JSON.stringify(pdf.content[2]).includes('11:30 AM'))
    const rows = pdf.content[3].table.body
    const status = rows.find(([label])=>label.text === 'Status of the Service Call')[2]
    assert.equal(status.text,'Completed')
    assert.equal(status.bold,true)
    const feedback = rows.find(([label])=>label.text === 'Customer Feedback')
    if (rating>=1 && rating<=5) {
      const stars=feedback[2].stack[0].columns[0].canvas
      assert.equal(stars.length,5)
      assert.equal(stars.filter(s=>s.color==='black').length,rating)
    } else assert.equal(feedback,undefined)
    const block=pdf.content.find(node=>node.id==='signature-block')
    assert.equal(block.unbreakable,true)
    const [customer,engineer]=block.stack[0].columns
    assert.ok(!customer.stack[1].svg.includes('<circle'))
    assert.ok(engineer.stack[1].svg.includes('<circle'))
    assert.ok(customer.stack[3].text.includes('11:32 AM'))
  }
})
