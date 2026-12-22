import { currency, formatTotals, parsePrice, reportAmounts } from './reportAmounts.mjs'

function priceFields(price = '', split = false) {
  return { price, inclusive: false, sgst: split ? 9 : 0, cgst: split ? 9 : 0, tax118: false }
}

// Extra lines are snapshots owned by the report, independent of ticket product IDs.
export function newReportProduct(id) {
  return { id, name: '', quantity: 1, ...priceFields() }
}

export function validReportProduct({ name, quantity }) {
  return typeof name === 'string' && name.isWellFormed() && name.trim().length > 0 &&
    name.length <= 255 && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 4294967295
}

export function productIdentity(line) {
  return {
    id: line.id,
    name: [line.product, line.brand, line.model].filter(Boolean).join(' ') || 'Product',
    quantity: line.quantity,
  }
}

export function reportPricing(report, products = []) {
  if (report.pricing) return report.pricing
  return {
    service: priceFields(report.charges, report.includeGST),
    products: products.map(line => ({ ...productIdentity(line), ...priceFields() })),
  }
}

export function selectTax(line, key, value) {
  // Keep old report totals until staff explicitly change a tax selection.
  const other = key === 'sgst' ? 'cgst' : 'sgst'
  return { ...line, [key]: value, [other]: value === 18 ? 0 : line[other], tax118: false }
}

export function unitAmounts(line) {
  const { price, inclusive, sgst, cgst, tax118 } = line
  const entered = parsePrice(price)
  if (entered === null) return null
  const rate = tax118 ? 118 : sgst + cgst
  const scale = tax118 ? 10000 : 100
  // Preserve the entered side exactly, including inclusive prices that round by a paisa.
  const tax = Math.round(entered * rate / (inclusive ? scale + rate : scale))
  const base = inclusive ? entered - tax : entered
  const taxes = []
  if (tax118) taxes.push(['Tax (1.18%)', tax])
  // Round the combined rate once. Assign any odd paisa to SGST.
  const state = cgst && sgst ? Math.ceil(tax / 2) : sgst ? tax : 0
  if (sgst) taxes.push(['SGST (' + sgst + '%)', state])
  if (cgst) taxes.push(['CGST (' + cgst + '%)', tax - state])
  return { base, total: base + tax, taxes }
}

export function priceValue(line, inclusive) {
  if (line.inclusive === inclusive) return line.price
  const amounts = unitAmounts(line)
  if (!amounts) return ''
  return ((inclusive ? amounts.total : amounts.base) / 100).toFixed(2)
}

const money = paise => currency.format(paise / 100)

// Consent and PDF use the same ordered rows, including products without a price.
export function reportItems(report, ticketProducts) {
  const { service, products, extraProducts = [] } = reportPricing(report, ticketProducts)
  const items = [...products, ...extraProducts]
  if (service.price) items.push({ ...service, name: 'Service charge', quantity: 1 })
  return items
}

export function reviewLine(line, unit = unitAmounts(line)) {
  const name = line.name ?? 'Service charge'
  const quantity = line.quantity ?? 1
  if (!unit) return { name, quantity, unit: '—', total: '—' }
  return {
    name,
    quantity,
    unit: money(unit.base),
    rates: unit.taxes.map(([label]) => label).join(' + '),
    total: money(unit.total * quantity),
  }
}

export function pricedAmounts(report, advanceAmount) {
  if (!report.pricing && !report.includeGST) {
    return reportAmounts(report.charges, false, advanceAmount)
  }

  const { service, products, extraProducts = [] } = reportPricing(report)
  if (!extraProducts.every(validReportProduct)) return null
  let base = 0
  let total = 0
  const taxes = new Map()
  const lines = []
  for (const line of [service, ...products, ...extraProducts]) {
    if (line.price === '') continue
    const unit = unitAmounts(line)
    if (!unit) return null
    const quantity = line.quantity ?? 1
    base += unit.base * quantity
    total += unit.total * quantity
    if (!Number.isSafeInteger(total * 100)) return null
    for (const [label, amount] of unit.taxes) {
      taxes.set(label, (taxes.get(label) ?? 0) + amount * quantity)
    }
    lines.push(reviewLine(line, unit))
  }
  const amounts = formatTotals(lines.length ? base : null, taxes.size ? total - base : null, advanceAmount)
  if (!amounts) return null
  amounts.taxes = Array.from(taxes, ([label, amount]) => [label, money(amount)])
  // Unpriced additions still need to be visible during customer review.
  for (const { name, quantity, price } of extraProducts) {
    if (price === '') lines.push({ name, quantity, unit: '—', total: '—' })
  }
  if (extraProducts.length || products.some(line => line.price !== '')) amounts.lines = lines
  return amounts
}
