import { currency, formatTotals, parsePrice } from './reportAmounts.mjs'
import { unitAmounts } from './reportPricing.mjs'

export const maxQuotationLines = 100
export const quotationNumber = id => 'Q-' + String(id).padStart(6, '0')
export const money = paise => currency.format(paise / 100)
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
})
// ISO calendar day in the same business timezone as the printed quotation.
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' })
export const quotationDay = (timestamp = Date.now()) => calendar.format(timestamp)

export const quotationDate = timestamp => dateFormat.format(timestamp)

// Price and inclusive total are both per unit. Round once per unit, then multiply.
export function quotationLine(line) {
  const { quantity, sgst, cgst, price, inclusive } = line
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 4294967295 ||
      ![0, 9, 18].includes(sgst) || ![0, 9, 18].includes(cgst) || sgst + cgst > 18 ||
      typeof inclusive !== 'boolean' || parsePrice(price) === null) return null

  const unit = unitAmounts({ price, inclusive, sgst, cgst })
  const total = unit.total * quantity
  if (!Number.isSafeInteger(total * 100)) return null
  return {
    price: unit.base,
    inclusive: unit.total,
    base: unit.base * quantity,
    sgst: sgst ? unit.taxes[0][1] * quantity : 0,
    cgst: cgst ? unit.taxes.at(-1)[1] * quantity : 0,
    total,
  }
}

export function quotationAmounts(products) {
  if (!products.length || products.length > maxQuotationLines) return null
  const totals = { base: 0, sgst: 0, cgst: 0, total: 0 }
  for (const product of products) {
    const amounts = quotationLine(product)
    if (!amounts) return null
    for (const key of Object.keys(totals)) totals[key] += amounts[key]
    if (!Number.isSafeInteger(totals.total * 100)) return null
  }
  const { words } = formatTotals(totals.base, totals.sgst + totals.cgst)
  return { ...totals, words }
}

