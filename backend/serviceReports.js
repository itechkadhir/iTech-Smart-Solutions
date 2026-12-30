import { serviceCallStatuses } from '../shared/recordOptions.mjs'
import { serviceReportVersion, usesServiceReportTerms } from '../frontend/src/serviceReportTerms.js'
import { warrantyVersion } from '../frontend/src/warrantyTerms.js'
import { amcVersion } from '../frontend/src/amcTerms.js'
import { isAmc } from '../frontend/src/amcCoverage.js'
import { parsePrice } from '../frontend/src/reportAmounts.js'
import { pricedAmounts, priceValue, productIdentity, validReportProduct } from '../frontend/src/reportPricing.js'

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

// Staff-only notes stay with the call when it progresses to a different status.
const callNotes = ['cancellationReason', 'escalationReason', 'nextSteps']

function validLine(line, product = false, extra = false) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return false
  if (Object.keys(line).length !== (product ? (extra && line.brand !== undefined ? 9 : 8) : 5)) return false
  const { price, inclusive, sgst, cgst, tax118 } = line
  if (typeof inclusive !== 'boolean' || typeof tax118 !== 'boolean') return false
  if (![0, 9, 18].includes(sgst) || ![0, 9, 18].includes(cgst)) return false
  if (sgst + cgst > 18 || (tax118 && sgst + cgst !== 0)) return false
  if (price !== '' && parsePrice(price) === null) return false
  if (!product) return true
  if (!Number.isSafeInteger(line.id) || line.id < 0) return false
  if (extra) return validReportProduct(line)
  return typeof line.name === 'string' && line.name.length > 0 && line.name.length <= 767 &&
    Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 4294967295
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
  const { rating, pricing: prices } = report ?? {}
  if (rating !== undefined && ![1, 2, 3, 4, 5].includes(rating)) return 'Choose 1 to 5 stars.'
  if (report?.callStatus !== undefined && report.callStatus !== '' && !serviceCallStatuses.includes(report.callStatus)) {
    return 'Choose a valid service call status.'
  }
  if (report?.time !== undefined && (typeof report.time !== 'string' || (report.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(report.time)))) {
    return 'Enter a valid report time.'
  }
  if (report?.whatsapp !== undefined && (typeof report.whatsapp !== 'string' || report.whatsapp.length > 50 || !report.whatsapp.isWellFormed())) {
    return 'Check the WhatsApp number.'
  }
  for (const key of callNotes) {
    const note = report?.[key]
    if (note !== undefined && (typeof note !== 'string' || note.length > 4000 || !note.isWellFormed())) {
      return 'Check the service call notes (maximum 4000 characters per field).'
    }
  }
  if (report?.serviceReportVersion !== undefined && report.serviceReportVersion !== serviceReportVersion)
    return 'Check the service terms and reopen the report.'
  if (report?.warrantyVersion !== undefined && (report.serviceType !== 'Warranty' || report.warrantyVersion !== warrantyVersion)) {
    return 'Check the warranty terms and reopen the report.'
  }
  if (report?.amc !== undefined && (!isAmc(report.serviceType) || report.amc?.version !== amcVersion))
    return 'Check the AMC terms and reopen the report.'
  if (report?.serviceType === 'Project' && (!report.acceptedQuote || report.serviceReportVersion !== serviceReportVersion ||
      report.callStatus === serviceCallStatuses[1])) return 'Reopen the accepted project report.'
  if (report?.acceptedQuote !== undefined && (!report.acceptedQuote || !usesServiceReportTerms(report) ||
      prices !== undefined || report.includeGST || report.charges !== '')) return 'Reopen the linked service report.'
  if (report?.reportProducts !== undefined && (!report.acceptedQuote || !pricedAmounts(report) ||
      Buffer.byteLength(JSON.stringify(report)) >= 220000)) return 'Check the report products, prices, taxes and discount.'
  const optional = ['reportProducts','acceptedQuote','pricing','rating','time','whatsapp','callStatus','serviceReportVersion','warrantyVersion','amc', ...callNotes].filter(key => report?.[key] !== undefined).length
  if (
    typeof report?.includeGST !== 'boolean' ||
    Object.keys(report).length !== Object.keys(textLimits).length + 1 + optional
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
    const extras = pricing?.extraProducts
    if (extras !== undefined && (
      !Array.isArray(extras) ||
      !extras.every(line => validLine(line, true, true) && !line.tax118) ||
      new Set(extras.map(line => line.id)).size !== extras.length
    )) return 'Check the added product names, quantities, prices and taxes.'

    if (!pricing || Object.keys(pricing).length !== (extras === undefined ? 2 : 3) ||
        !validLine(pricing.service) ||
        !Array.isArray(pricing.products) ||
        !pricing.products.every(line => validLine(line, true)) ||
        report.includeGST || charges !== priceValue(pricing.service, false) || !pricedAmounts(report)) {
      return 'Check product prices, quantities and tax selections.'
    }
  }

  if (engineer && !['R. Kadhirvelan', 'other'].includes(engineer)) {
    return 'Choose a service engineer.'
  }
  return null
}
