import { unitAmounts, currency, formatTotals, parsePrice } from './reportAmounts.js'
import { pricingVersion, reverseAmounts } from '../../shared/quotationPricing.mjs'

export const company = [
  'iTech Smart Solutions India (P) Ltd.',
  '#3, 1st Street, Yashoda Nagar, Keelkattalai, Chennai 600117',
  '8072806219 / 9841330858',
  'support@itechsmartsolutions.com',
  'www.itechsmartsolutions.com',
  'GSTIN  33AADCI7846L1Z7',
]

export function newItem() {
  return { id: crypto.randomUUID(), name: '', description: '', hsn: '', quantity: '1', price: '', sgst: 9, cgst: 9 }
}

export function newQuotation() {
  const now = new Date()
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  const date = today.toISOString().slice(0, 10)
  today.setUTCDate(today.getUTCDate() + 30)
  const id = crypto.randomUUID()
  return {
    id, pricingVersion, number: 'Q-' + date.replaceAll('-', '') + '-' + id.slice(0, 6).toUpperCase(),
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

// Inclusive prices supply the total GST. Split it once, assigning any odd
// paisa to SGST. A discount on another product must not disturb this split.
function lineTaxes(row, base, exactTax) {
  const { sgst, cgst, igst = 0 } = row
  const inclusive = row.inclusiveAmount !== undefined || row.inclusive
  const combined = exactTax ?? Math.round(base * (sgst + cgst + igst) / 100)
  const taxes = []
  for (const key of ['sgst', 'cgst', 'igst']) {
    const rate = row[key]
    if (!rate) continue
    let value = Math.round(base * rate / 100)
    if (inclusive) {
      value = sgst && cgst
        ? (key === 'sgst' ? Math.ceil(combined / 2) : Math.floor(combined / 2))
        : combined
    }
    taxes.push([key.toUpperCase() + ' (' + rate + '%)', value])
  }
  return taxes
}

export function productAmounts(item, perLine = true) {
  const quantity = Number(item.quantity)
  if (item.quantity !== '' && (!Number.isSafeInteger(quantity) || quantity < 1)) return null
  const { sgst, cgst, igst = 0 } = item
  if (perLine && (![sgst, cgst].every(rate => [0, 9, 18].includes(rate)) ||
      sgst + cgst > 18 || (igst !== 0 && (igst !== 18 || sgst || cgst)))) return null
  const reversed = item.inclusiveAmount !== undefined
  const price = parsePrice(reversed ? item.inclusiveAmount : item.price || '0')
  if (price === null || (reversed && item.inclusive)) return null
  if (item.quantity === '') return { ...item, unit: price, amount: 0, gross: 0, taxes: [] }
  if (reversed || (perLine && item.inclusive)) {
    const gross = reversed ? price : price * quantity
    if (!Number.isSafeInteger(gross * 118)) return null
    const amounts = reverseAmounts(gross, quantity, igst || sgst, cgst)
    return { ...item, ...amounts, gross, price: reversed ? amounts.price : item.price,
      taxes: lineTaxes(item, amounts.amount, amounts.tax) }
  }
  const unit = item.inclusive ? unitAmounts({ ...item, sgst: igst || sgst, price: item.price || '0' }).base : price
  const amount = unit * quantity
  if (!Number.isSafeInteger(amount * 118)) return null
  const taxes = lineTaxes(item, amount)
  const gross = item.inclusive ? price * quantity : taxes.reduce((sum, [, tax]) => sum + tax, amount)
  return { ...item, unit, amount, gross, taxes }
}

function proportionalShare(amount, balance, subtotal) {
  if (!amount || !balance) return 0
  return Number((BigInt(amount) * BigInt(balance) + BigInt(subtotal) / 2n) / BigInt(subtotal))
}

export function quoteTotals({ items, discount, id, totalPaise, pricingVersion: version }, forReport = false) {
  const current = version === pricingVersion || (version == null && !id && totalPaise == null)
  const perLine = current || version === 2
  const rebate = parsePrice(discount || '0')
  const rows = items.map(item => productAmounts(item, perLine))
  if (rows.includes(null) || rebate === null) return { error: 'Enter whole quantities and amounts with up to two decimal places.' }
  const subtotal = rows.reduce((sum, row) => sum + row.amount, 0)
  if (!Number.isSafeInteger(subtotal * 118)) return { error: 'The quotation amount is too large.' }
  if (rebate > subtotal) return { error: 'Discount cannot exceed the subtotal.' }
  const taxable = subtotal - rebate
  let remaining = subtotal
  let discountLeft = rebate
  let allocated = 0
  const groups = new Map()
  for (const row of rows) {
    // Split the remaining discount between this line and the rest. Each
    // extra paisa goes to one line without taking it from another line.
    let base = row.amount
    if (current) {
      const share = proportionalShare(row.amount, discountLeft, remaining)
      discountLeft -= share
      base -= share
    } else {
      // Older documents rounded cumulative shares. Preserve them on reprint.
      const running = subtotal - remaining + row.amount
      base = (rebate ? proportionalShare(running, taxable, subtotal) : running) - allocated
    }
    remaining -= row.amount
    // Unversioned saved quotes used grouped rounding, and the earliest
    // records used per-unit taxes. Reprints retain both original policies.
    const reversed = row.inclusiveAmount !== undefined
    const perUnit = !perLine && !rebate && !reversed && !row.igst && id?.startsWith('legacy-')
    if (!current && !perUnit) allocated += base
    if (perLine || perUnit || (reversed && !rebate)) {
      const taxes = perUnit ? unitAmounts({ ...row, price: row.price || '0' }).taxes
        : base === row.amount || !rebate ? row.taxes : lineTaxes(row, base)
      for (const [label, value] of taxes) {
        const group = groups.get(label) ?? { label, base: 0, rate: 0, amount: 0 }
        group.amount += perUnit ? value * Number(row.quantity) : value
        groups.set(label, group)
      }
      continue
    }
    for (const key of ['sgst', 'cgst', 'igst']) {
      const rate = row[key]
      if (!rate) continue
      const label = key.toUpperCase() + ' (' + rate + '%)'
      const group = groups.get(label) ?? { label, base: 0, rate, amount: 0 }
      group.rate = rate
      group.base += base
      groups.set(label, group)
    }
  }
  const taxes = [...groups.values()].map(({ label, rate, base, amount }) => [label, amount + Math.round(base * rate / 100)])
  const tax = taxes.reduce((sum, [, value]) => sum + value, 0)
  const adjustment = perLine || totalPaise == null ? 0 : Number(totalPaise) - taxable - tax
  if (adjustment) taxes.push(['Original adjustment', adjustment])
  if (forReport) {
    return {
      subtotal: inr(subtotal), discount: rebate ? inr(rebate) : '',
      basePaise: taxable, taxPaise: tax + adjustment,
      taxes: taxes.map(([label, value]) => [label, inr(value)]),
      lines: rows.map(row => ({
        id: row.id, name: [row.brand, row.name, row.description].filter(Boolean).join(' '),
        quantity: row.quantity === '' ? '' : Number(row.quantity), unit: inr(row.unit), total: inr(row.amount),
        rates: row.taxes.map(([label]) => label).join(' + '),
      })),
    }
  }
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
