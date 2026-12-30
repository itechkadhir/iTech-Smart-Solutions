import { currency, formatTotals, parsePrice, reportAmounts, unitAmounts } from './reportAmounts.js'
import { quoteTotals } from './quotation.js'

export { unitAmounts }

function priceFields(price = '', split = false) {
  return { price, inclusive: false, sgst: split ? 9 : 0, cgst: split ? 9 : 0, tax118: false }
}

// Extra lines are snapshots owned by the report, independent of ticket product IDs.
export function newReportProduct(id) {
  return { id, brand: '', name: '', quantity: 1, ...priceFields() }
}

function validBrand(brand) {
  return brand === undefined || (typeof brand === 'string' && brand.isWellFormed() && brand.length <= 255)
}

export function validReportProduct({ name, quantity, brand }) {
  return validBrand(brand) && typeof name === 'string' && name.isWellFormed() &&
    name.length <= 255 && (quantity === '' || (Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 4294967295))
}

export function reportProductName(line) {
  return [line.brand?.trim(), line.name].filter(Boolean).join(' ')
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

export function priceValue(line, inclusive) {
  if (line.inclusive === inclusive) return line.price
  const amounts = unitAmounts(line)
  if (!amounts) return ''
  return ((inclusive ? amounts.total : amounts.base) / 100).toFixed(2)
}

const money = paise => currency.format(paise / 100)

// Preserve the accepted snapshot. Only the report's editable rows are recalculated.
function validChargeItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const { id, name, quantity, price, inclusive, inclusiveAmount } = item
  return Object.keys(item).every(key =>
    ['id', 'name', 'brand', 'description', 'quantity', 'price', 'inclusive', 'inclusiveAmount', 'sgst', 'cgst', 'igst'].includes(key)) &&
    validBrand(item.brand) &&
    (item.description === undefined || (typeof item.description === 'string' && item.description.isWellFormed() && item.description.length <= 1000)) &&
    typeof id === 'string' && id.length > 0 && id.length <= 64 &&
    typeof name === 'string' && name.isWellFormed() && name.length <= 1512 &&
    (quantity === '' || (Number.isSafeInteger(quantity) && quantity > 0)) &&
    typeof inclusive === 'boolean' && (price === '' || parsePrice(price) !== null) &&
    (inclusiveAmount === undefined || (!inclusive && parsePrice(inclusiveAmount) !== null))
}

function productCharges(accepted, items) {
  if (!accepted || !Array.isArray(items) || !items.length || !items.every(validChargeItem) ||
      new Set(items.map(item => item.id)).size !== items.length) return null
  // Older snapshots store the discount as an INR display string.
  if (typeof accepted.discount !== 'string') return null
  const discount = accepted.discount.replace(/[₹,\s]/g, '') || ''
  const result = quoteTotals({ items, discount }, true)
  return result.error ? null : result
}

export function pricedAmounts(report, advanceAmount) {
  if (report.acceptedQuote) {
    const { number } = report.acceptedQuote
    const charges = report.reportProducts === undefined ? report.acceptedQuote :
      productCharges(report.acceptedQuote, report.reportProducts)
    if (!charges) return null
    const { lines, taxes, basePaise, taxPaise, subtotal, discount } = charges
    const totals = formatTotals(basePaise, taxPaise, advanceAmount)
    return totals && { ...totals, quotation: number, lines, taxes, subtotal, discount }
  }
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
    lines.push({
      name: line.name ? reportProductName(line) : 'Service charge',
      quantity,
      unit: money(unit.base),
      rates: unit.taxes.map(([label]) => label).join(' + '),
      total: money(unit.total * quantity),
    })
  }
  const amounts = formatTotals(lines.length ? base : null, taxes.size ? total - base : null, advanceAmount)
  if (!amounts) return null
  amounts.taxes = Array.from(taxes, ([label, amount]) => [label, money(amount)])
  // Unpriced additions still need to be visible during customer review.
  for (const line of extraProducts) {
    const { quantity, price } = line
    if (price === '') lines.push({ name: reportProductName(line), quantity, unit: '—', total: '—' })
  }
  if (extraProducts.length || products.some(line => line.price !== '')) amounts.lines = lines
  return amounts
}
