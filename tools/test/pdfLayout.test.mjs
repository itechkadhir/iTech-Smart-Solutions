import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDocument, OPS } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { renderQuotation } from '../../backend/quotationPdf.js'
import { challanPdf } from '../../backend/challanPdf.js'
import { amcPdf } from '../../backend/amcPdf.js'

const date = '2026-12-29'
const base = {
  date, time: '11:00', ticketId: 'T-1', customer: { name: 'Example' },
  address: 'Chennai', receiver: 'Recipient', person: 'Employee',
}
const quote = { date, valid: '2027-01-28', name: 'Example', number: 'QT-01' }
const product = { name: 'Printer', price: '100', quantity: '1', sgst: 9, cgst: 9 }

async function inspect(bytes, identifiers = []) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(1)
    const items = (await page.getTextContent()).items.filter(item => item.str.trim())
    const right = page.view[2] - 36
    for (const { transform, width, str } of items) {
      assert.ok(transform[4] >= 36 && transform[4] + width <= right, 'Outside border: ' + str)
    }
    // Wide descriptions can push the table past the frame before any text crosses it.
    const { fnArray, argsArray } = await page.getOperatorList()
    for (const [i, op] of fnArray.entries()) {
      if (op !== OPS.constructPath) continue
      const bounds = argsArray[i][2]
      if (bounds && bounds[0] >= 40) assert.ok(bounds[2] <= right, 'Grid crosses the right border')
    }
    const text = items.map(item => item.str).join('').replace(/\s/g, '')
    for (const id of identifiers) assert.ok(text.includes(id), 'Missing text: ' + id)
    return items
  } finally {
    await task.destroy()
  }
}

function checkLine(items, label, ...amounts) {
  const anchor = items.find(item => item.str === label)
  assert.ok(anchor, 'Missing or split: ' + label)
  const line = items.filter(item => Math.abs(item.transform[5] - anchor.transform[5]) < 1)
    .map(item => item.str).join('')
  for (const value of amounts) assert.ok(line.includes(value), label + ' missing intact amount ' + value)
}

test('quotation keeps wide references, product text and the table inside the border', async () => {
  const wide = 'W'.repeat(16)
  const number = 'Q' + wide, reference = 'R' + wide, description = 'W' + wide
  const item = { ...product, name: 'P' + wide, description, hsn: '01234567' }
  await inspect(await renderQuotation({ ...quote, number, reference, items: [item] }),
    [number, reference, item.name, description, item.hsn])
})

test('challan distinguishes missing draft fields from a genuine zero rate', async () => {
  for (const rate of ['', '0']) {
    const bytes = await challanPdf({
      ...base, date: '', time: '', sale: true, total: 0, number: 'DC-03',
      items: [{ description: 'Printer', quantity: '1', rate, amount: 0 }],
    })
    const items = await inspect(bytes, ['DeliveryDate', 'Printer'])
    assert.doesNotMatch(items.map(item => item.str).join(''), /undefined|NaN|12:00 AM/)
    const rowY = items.find(item => item.str === 'Printer').transform[5]
    const prices = items.filter(item => item.str === '0.00' && Math.abs(item.transform[5] - rowY) < 1)
    assert.equal(prices.length, rate === '' ? 0 : 2)
  }
})

test('challan shows both signing times and seals only the delivery signature when selected', async () => {
  const ink = { strokes: [[[5, 10], [15, 70], [20, 5]]], signedAt: '2026-12-25T06:00:00Z' }
  for (const sealed of [false, true]) {
    const bytes = await challanPdf({
      ...base, number: 'DC-02', sale: true, total: 10000,
      items: [{ description: 'Printer', quantity: '1', rate: '100', amount: 10000 }],
      receiverInk: { ...ink, sealed: true }, deliveryInk: { ...ink, sealed },
    })
    const items = await inspect(bytes, ['Recipient', 'Employee', 'Receiver’sSignature', 'DeliveryPerson’sSignature&Seal'])
    const text = items.map(item => item.str).join('').replace(/\s/g, '')
    assert.equal(text.match(/Signedat:25Dec2026,11:30AMIST/g)?.length, 2)
    assert.equal(text.match(/CHENNAI/g)?.length ?? 0, sealed ? 1 : 0)
    if (sealed) assert.ok(items.find(item => item.str.includes('CHENNAI')).transform[4] > 297)
  }
})

for (const kind of ['After Service', 'New Product', 'Project']) {
  test(kind + ' challan keeps all wide transport fields inside the border', async () => {
    const wide = 'W'.repeat(15)
    const eway = 'E' + wide, transport = 'T' + wide, vehicle = 'V' + wide
    const doc = {
      ...base, number: 'DC-01', sale: kind !== 'After Service', eway, transport, vehicle,
      ...(kind === 'Project' && { project: 'Office', deliveryType: 'Full delivery' }),
      total: 10000, discrepancies: 'None',
      items: [{ description: 'Printer', quantity: '1', rate: '100', amount: 10000,
        ordered: 1, delivered: 0, remaining: 0 }],
    }
    const items = await inspect(await challanPdf(doc), [eway, transport, vehicle])
    const note = '(Refer to the Delivery Terms and Conditions on the following page.)'
    const lines = items.filter(item => item.str === note)
    assert.equal(lines.length, 1)
    const [line] = lines
    assert.ok(Math.abs(line.transform[4] + line.width / 2 - 595.28 / 2) < 1)
    for (const caption of ['Receiver’s Signature', 'Delivery Person’s Signature & Seal']) {
      assert.ok(items.find(item => item.str === caption).transform[5] > line.transform[5])
    }
  })
}

test('quotation keeps large prices, taxes and totals on their own rows', async () => {
  const items = await inspect(await renderQuotation({
    ...quote, items: [{ ...product, hsn: '85044010', price: '749999999925.00' }],
  }))
  checkLine(items, 'S.No.', 'SGST (9%)', 'CGST (9%)')
  checkLine(items, 'Printer', '7,49,99,99,99,925.00', '67,49,99,99,993.25', '8,84,99,99,99,911.50')
  checkLine(items, 'Subtotal', '₹7,49,99,99,99,925.00')
  checkLine(items, 'Taxable Amount', '₹7,49,99,99,99,925.00')
  const summary = items.slice(items.findIndex(item => item.str === 'Subtotal'))
  checkLine(summary, 'SGST (9%)', '₹67,49,99,99,993.25')
  checkLine(summary, 'CGST (9%)', '₹67,49,99,99,993.25')
  checkLine(items, 'Grand Total', '₹8,84,99,99,99,911.50')
})

test('mixed quotation tax headings and long amounts stay inside the frame with HSN', async () => {
  const line = { ...product, price: '12345678.99', quantity: '34', hsn: '85044010' }
  await inspect(await renderQuotation({ ...quote, items: [
    line, { ...line, sgst: 18, cgst: 0 }, { ...line, igst: 18, sgst: 0, cgst: 0 },
  ] }), ['SGST(9%,18%)', 'CGST(9%)', 'IGST(18%)', '7,55,55,555.42', '49,53,08,641.08'])
})

test('AMC keeps large rates, amounts and totals together with their paise', async () => {
  const items = await inspect(await amcPdf({
    ...base, number: 'AMC-01', type: 'New AMC', category: 'Comprehensive',
    start: date, expiry: '2027-12-28', visits: '4', breakdowns: '6',
    items: [{ description: 'Printer', rate: '999999999.99', quantity: '9999', hsn: '8443' }],
  }))
  checkLine(items, 'Printer', '99,99,99,999.99', '99,98,99,99,99,900.01')
  checkLine(items, 'Subtotal', '₹99,98,99,99,99,900.01')
  checkLine(items, 'SGST (9%)', '₹8,99,90,99,99,991.00')
  checkLine(items, 'CGST (9%)', '₹8,99,90,99,99,991.00')
  checkLine(items, 'Grand Total', '₹1,17,98,81,99,99,882.01')
})
