import { pricedAmounts } from '../../frontend/src/reportPricing.js'
import { reportView } from '../../frontend/src/signing/reportView.js'
import { validateReport } from '../serviceReports.js'
import { check, decode, digest } from './validation.js'

export function snapshotOf(row) {
  check(row?.details, 'Save the service report first.', 409)
  const report = { ...decode(row.details) }
  delete report.signatures
  check(!validateReport(report), 'Check and save the service report first.', 409)
  const amounts = pricedAmounts(report, row.advanceAmount)
  const snapshot = reportView(row, report, amounts)
  return { snapshot, hash: digest(JSON.stringify(snapshot)) }
}
