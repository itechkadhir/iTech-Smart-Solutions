import { serviceTerms } from '../serviceTerms.js'

export function reportView(ticket, report, amounts) {
  const { id, name, contact, mobile, email, address, issue } = ticket
  const { serial, date, product, serviceType, action, recommendation } = report
  return {
    ticket: { id, name, contact, mobile, email, address, issue },
    report: {
      serial,
      date,
      product,
      serviceType,
      action,
      recommendation,
      engineer: report.engineer === 'other' ? report.otherEngineer : report.engineer,
    },
    amounts,
    terms: serviceTerms,
  }
}
