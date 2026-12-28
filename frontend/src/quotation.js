import { unitAmounts } from './reportPricing.js'
import { currency, formatTotals, parsePrice } from './reportAmounts.js'
import { reverseAmounts } from '../../shared/quotationPricing.mjs'

export const company = [
  'iTech Smart Solutions India (P) Ltd.',
  '#3, 1st Street, Yashoda Nagar, Keelkattalai, Chennai 600117',
  '8072806219 / 9841330858',
  'support@itechsmartsolutions.com',
  'www.itechsmartsolutions.com',
  'GSTIN  33AADCI7846L1Z7',
]

export function newItem() {
  return { id: crypto.randomUUID(), name: '', description: '', quantity: '1', price: '', sgst: 9, cgst: 9 }
}

export function newQuotation() {
  const now = new Date()
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  const date = today.toISOString().slice(0, 10)
  today.setUTCDate(today.getUTCDate() + 30)
  const id = crypto.randomUUID()
  return {
    id, number: 'Q-' + date.replaceAll('-', '') + '-' + id.slice(0, 6).toUpperCase(),
    date, valid: today.toISOString().slice(0, 10), subject: '', reference: '',
    name: '', contact: '', address: '', mobile: '', email: '', gst: '',
    items: [newItem()], discount: '',
    terms: 'Prices are in INR. Taxes are shown separately.\nDelivery dates will be agreed upon at confirmation.',
    payment: '', notes: 'Thank you for the opportunity to quote.',
    signer: '', designation: '',
  }
}

export const inr = paise => currency.format(paise / 100)

export function earlierDraft(quote) {
  return {
    contact: '', gst: '', terms: '', notes: '', signer: '', designation: '', discount: '',
    ...quote, valid: quote.valid || '',
    items: quote.items.map(item => ({
      description: '', ...item, quantity: String(item.quantity), price: String(item.price),
    })),
  }
}

export function productAmounts(item) {
  const quantity = Number(item.quantity)
  if (!Number.isSafeInteger(quantity) || quantity < 1) return null
  if (item.inclusiveAmount !== undefined) {
    const gross = parsePrice(item.inclusiveAmount)
    if (gross === null) return null
    return { ...item, ...reverseAmounts(gross, quantity, item.igst || item.sgst, item.cgst), gross }
  }
  const price = parsePrice(item.price || '0')
  if (price === null) return null
  const unit = item.inclusive ? unitAmounts({ ...item, sgst: item.igst || item.sgst, price: item.price || '0' }).base : price
  const amount = unit * quantity
  const gross = item.inclusive ? price * quantity
    : amount + Math.round(amount * (item.igst || item.sgst) / 100) + Math.round(amount * item.cgst / 100)
  return { ...item, unit, amount, gross }
}

export function quoteTotals({ items, discount, id, totalPaise }) {
  const rebate = parsePrice(discount || '0')
  const rows = items.map(productAmounts)
  if (rows.includes(null) || rebate === null) return { error: 'Enter whole quantities and amounts with up to two decimal places.' }
  const subtotal = rows.reduce((sum, row) => sum + row.amount, 0)
  if (!Number.isSafeInteger(subtotal * 118)) return { error: 'The quotation amount is too large.' }
  if (rebate > subtotal) return { error: 'Discount cannot exceed the subtotal.' }
  const taxable = subtotal - rebate
  // Apportion the discount across rates. Cumulative rounding keeps every paisa accounted for.
  let running = 0
  let allocated = 0
  const groups = new Map()
  for (const row of rows) {
    running += row.amount
    const target = subtotal
      ? Number((BigInt(running) * BigInt(taxable) + BigInt(subtotal) / 2n) / BigInt(subtotal))
      : 0
    const reversed = row.inclusiveAmount !== undefined
    const legacy = !rebate && !reversed && !row.igst && id?.startsWith('legacy-')
    if (legacy) {
      for (const [label, value] of unitAmounts({ ...row, price: row.price || '0' }).taxes) {
        const group = groups.get(label) ?? { label, base: 0, rate: 0, amount: 0 }
        group.amount += value * Number(row.quantity)
        groups.set(label, group)
      }
      continue
    }
    for (const key of ['sgst', 'cgst', 'igst']) {
      const rate = row[key]
      if (!rate) continue
      const label = key.toUpperCase() + ' (' + rate + '%)'
      const group = groups.get(label) ?? { label, base: 0, rate, amount: 0 }
      if (reversed && !rebate) {
        // Keep the entered total exact. Assign an odd paisa to SGST.
        group.amount += row.sgst && row.cgst
          ? (key === 'sgst' ? Math.ceil(row.tax / 2) : Math.floor(row.tax / 2))
          : row.tax
      } else {
        group.base += target - allocated
      }
      groups.set(label, group)
    }
    allocated = target
  }
  const taxes = [...groups.values()].map(({ label, rate, base, amount }) => [label, amount + Math.round(base * rate / 100)])
  const tax = taxes.reduce((sum, [, value]) => sum + value, 0)
  const adjustment = totalPaise == null ? 0 : Number(totalPaise) - taxable - tax
  if (adjustment) taxes.push(['Original adjustment', adjustment])
  const totals = formatTotals(taxable, tax + adjustment)
  return {
    rows, ...totals,
    summary: [
      ['Subtotal', inr(subtotal)],
      ['Discount', (rebate ? '−' : '') + inr(rebate)],
      ['Taxable amount', inr(taxable)],
      ...taxes.map(([label, value]) => [label, inr(value)]),
      ['Grand total (INR)', totals.total],
    ],
  }
}
