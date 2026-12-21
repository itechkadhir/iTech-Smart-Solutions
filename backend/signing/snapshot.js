import { reportAmounts } from '../../frontend/src/reportAmounts.js'
import { reportView } from '../../frontend/src/signing/reportView.js'
import { validateReport } from '../serviceReports.js'
import { check, decode, digest } from './validation.js'

export function snapshotOf(row) {
  check(row?.details, 'Save the service report first.', 409)
  const report = decode(row.details)
  check(!validateReport(report), 'Check and save the service report first.', 409)
  const amounts = reportAmounts(report.charges, report.includeGST)
  const snapshot = reportView(row, report, amounts)
  return { snapshot, hash: digest(JSON.stringify(snapshot)) }
}
