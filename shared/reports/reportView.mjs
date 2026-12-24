import { reportItems, reviewLine } from './reportPricing.mjs'
import { serviceTerms } from './serviceTerms.mjs'

export function reportView(ticket, report, amounts) {
  const { id, name, contact, mobile, email, address, issue } = ticket
  const items = reportItems(report, ticket.products)
  const hasProducts = report.pricing?.products.length || report.pricing?.extraProducts?.length ||
    (!report.pricing && ticket.products?.length)
  const { serial, date, product, serviceType, action, recommendation } = report
  return {
    ticket: {
      id, name, contact, mobile, email, address,
      ...(ticket.requestType === 'Product sales' ? {} : { issue }),
    },
    report: {
      serial,
      date,
      product,
      serviceType,
      action,
      recommendation,
      engineer: report.engineer === 'other' ? report.otherEngineer : report.engineer,
    },
    amounts: hasProducts ? { ...amounts, lines: items.map(item => reviewLine(item)) } : amounts,
    terms: serviceTerms,
  }
}
