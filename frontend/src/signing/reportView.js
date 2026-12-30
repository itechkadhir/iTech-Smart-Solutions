import { serviceReportTerms, serviceReportVersion, usesServiceReportTerms } from '../serviceReportTerms.js'
import { serviceTerms } from '../serviceTerms.js'
import { warrantyTerms, warrantyVersion } from '../warrantyTerms.js'
import { amcTerms, amcVersion } from '../amcTerms.js'
import { isAmc } from '../amcCoverage.js'

// Older signed reports retain the service terms included in their original hash.
export function reportTerms(report) {
  if (usesServiceReportTerms(report) && report.serviceReportVersion === serviceReportVersion) return serviceReportTerms
  if (isAmc(report.serviceType) && report.amc?.version === amcVersion) return amcTerms
  return report.serviceType === 'Warranty' && report.warrantyVersion === warrantyVersion
    ? warrantyTerms : serviceTerms
}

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
      // Omit absent fields to preserve the signed snapshots of earlier reports.
      ...(report.time && { time: report.time }),
      ...(report.whatsapp && { whatsapp: report.whatsapp }),
      ...(report.callStatus && { callStatus: report.callStatus }),
      ...(usesServiceReportTerms(report) && report.serviceReportVersion && { serviceReportVersion: report.serviceReportVersion }),
      ...(report.warrantyVersion && { warrantyVersion: report.warrantyVersion }),
      ...(report.amc && { amc: report.amc }),
      engineer: report.engineer === 'other' ? report.otherEngineer : report.engineer,
    },
    amounts,
    terms: reportTerms(report),
  }
}
