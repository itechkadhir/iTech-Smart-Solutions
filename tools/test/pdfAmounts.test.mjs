import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { challanPdf } from '../../backend/challanPdf.js'
import { renderReceipt } from '../../backend/signing/pdf.js'
import { reportDefinition } from '../../frontend/src/reportDefinition.js'
import { pricedAmounts } from '../../frontend/src/reportPricing.js'
import { reportTerms } from '../../frontend/src/signing/reportView.js'

async function firstPage(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(1)
    const items = (await page.getTextContent()).items.filter(item => item.str.trim())
    for (const { str, transform, width } of items) {
      assert.ok(transform[4] + width < page.view[2] - 36, 'Outside the right border: ' + str)
    }
    return items
  } finally {
    await task.destroy()
  }
}

test('challan keeps large rates and exact paise totals together on the item line', async () => {
  const total = 7_999_991_999_000_001
  const items = await firstPage(await challanPdf({
    sale: true, project: 'CCTV', deliveryType: 'Partial delivery', number: 'DC-01',
    ticketId: 'T-1', date: '2026-12-28', time: '11:00', customer: { name: 'Customer' },
    receiver: 'Recipient', person: 'Employee', address: 'Chennai', discrepancies: 'None', total,
    items: [{
      description: 'W'.repeat(16), hsn: '8525', quantity: '999999', ordered: 999999,
      delivered: 0, remaining: 0, rate: '79999999.99', amount: total,
    }],
  }))
  const rate = items.find(item => item.str === '7,99,99,999.99')
  const amounts = items.filter(item => item.str === '7,99,99,91,99,90,000.01')
  assert.equal(amounts.length, 2)
  assert.equal(rate.height, 10.3)
  assert.equal(amounts[0].transform[5], rate.transform[5])
})

test('service report keeps both large GST amounts readable next to long product codes', async () => {
  const ticket = { id: 'T-1', name: 'Example', mobile: '9876543210', issue: 'Check' }
  const report = {
    date: '2026-12-28', time: '11:00', serviceType: 'On-Call Service', serial: 'SR-01',
    product: 'Printer', action: 'Tested', engineer: 'Sample',
    pricing: {
      service: { price: '1250', sgst: 9, cgst: 9 },
      products: [{ name: 'W'.repeat(65), quantity: 99999, price: '999999.99', sgst: 9, cgst: 9 }],
    },
  }
  const definition = reportDefinition(ticket, report, pricedAmounts(report, ''), null, reportTerms(report))
  const items = await firstPage(await renderReceipt(definition))
  const taxes = items.filter(item => item.str === '8,99,99,10,000.00')
  assert.equal(taxes.length, 2)
  assert.ok(taxes.every(item => item.height === 9))
  assert.ok(items.some(item => item.str === '1,17,99,88,19,000.01' && item.height === 9))
})
