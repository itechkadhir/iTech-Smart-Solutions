import { parsePrice } from '../frontend/src/reportAmounts.js'
import { pricedAmounts, priceValue, productIdentity } from '../frontend/src/reportPricing.js'

const textLimits = {
  date: 10,
  serial: 255,
  product: 1000,
  serviceType: 255,
  action: 12000,
  recommendation: 12000,
  charges: 32,
  engineer: 255,
  otherEngineer: 255,
}

function validLine(line, product = false) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return false
  if (Object.keys(line).length !== (product ? 8 : 5)) return false
  const { price, inclusive, sgst, cgst, tax118 } = line
  if (typeof inclusive !== 'boolean' || typeof tax118 !== 'boolean') return false
  if (![0, 9, 18].includes(sgst) || ![0, 9, 18].includes(cgst)) return false
  if (sgst + cgst > 18 || (tax118 && sgst + cgst !== 0)) return false
  if (price !== '' && parsePrice(price) === null) return false
  return !product || (
    Number.isSafeInteger(line.id) && line.id >= 0 &&
    typeof line.name === 'string' && line.name.length > 0 && line.name.length <= 767 &&
    Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 4294967295
  )
}

export function sameReportProducts(prices, products) {
  return prices.length === products.length && prices.every((line, index) => {
    const product = products[index]
    return line.id === product.id && line.quantity === product.quantity &&
      line.name === (product.name ?? productIdentity(product).name)
  })
}

// A save replaces the report. Require every key but allow empty field values.
export function validateReport(report) {
  if (
    typeof report?.includeGST !== 'boolean' ||
    Object.keys(report).length !== Object.keys(textLimits).length + (report.pricing === undefined ? 1 : 2)
  ) return 'Send all service report fields.'

  for (const [field, limit] of Object.entries(textLimits)) {
    const value = report[field]
    if (typeof value !== 'string' || !value.isWellFormed() || value.length > limit) {
      return `Invalid ${field} (maximum ${limit} characters).`
    }
  }

  const { date, charges, engineer } = report
  if (date) {
    const day = new Date(date)
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
      return 'Enter a valid report date.'
    }
  }
  if (charges && parsePrice(charges) === null) {
    return 'Enter valid charges with up to two decimal places.'
  }

  const { pricing } = report
  if (pricing !== undefined) {
    if (!pricing || Object.keys(pricing).length !== 2 || !validLine(pricing.service) ||
        !Array.isArray(pricing.products) ||
        !pricing.products.every(line => validLine(line, true)) ||
        report.includeGST || charges !== priceValue(pricing.service, false) || !pricedAmounts(report)) {
      return 'Check product prices, quantities and tax selections.'
    }
  }

  if (!['R. Kadhirvelan', 'other'].includes(engineer)) {
    return 'Choose a service engineer.'
  }
  return null
}
