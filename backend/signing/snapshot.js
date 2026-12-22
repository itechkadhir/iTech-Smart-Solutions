import { ticketProducts } from '../products/tickets.js'
import { pricedAmounts, reportPricing } from '../../shared/reports/reportPricing.mjs'
import { reportView } from '../../shared/reports/reportView.mjs'
import { validateReport } from '../serviceReports.js'
import { check, consent, decode, digest } from './validation.js'

export function snapshotOf(row) {
  check(row?.details, 'Save the service report first.', 409)
  const report = decode(row.details)
  check(!validateReport(report), 'Check and save the service report first.', 409)
  const amounts = pricedAmounts(report, row.advanceAmount)
  const snapshot = reportView(row, report, amounts)
  return { snapshot, hash: digest(JSON.stringify(snapshot)) }
}

export async function reviewedReport(db, ticket, details) {
  const products = details?.pricing ? [] : await ticketProducts(db, ticket)
  const review = snapshotOf({ ...ticket, products, details })
  // Old reports derive their product rows from the ticket until signing.
  if (!details.pricing && products.length) review.pricing = reportPricing(details, products)
  return review
}

export function signedReport(report, { snapshot, pricing }, input) {
  const { strokes, name, remarks, rating } = input
  return {
    ...report,
    ...(rating && { rating }),
    signed: {
      name, strokes, remarks, consent, snapshot,
      signedAt: new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
      ...(pricing && { pricing }),
    },
  }
}
