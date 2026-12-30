import { ClipboardCheck } from 'lucide-react'
import { completed } from './CallWorkflow.jsx'
import { pricedAmounts } from './reportPricing.js'
import { withServiceReportTerms } from './serviceReportTerms.js'
import { reportView } from './signing/reportView.js'
import { loadServiceReport, reportEditorPath, request, useRead } from './useRecords.js'
import SavedTicketDocument from './SavedTicketDocument.jsx'

export default function SavedServiceReport({ ticket }) {
  const { data, error, retry, refresh } = useRead(reportEditorPath(ticket.id))
  if (error) return (
    <div className="line" role="alert">
      Could not load the saved service report. <button type="button" onClick={retry}>Retry</button>
    </div>
  )
  const report = data?.report
  if (!report) return null
  // Receipt and notes workflows also save state here. Older signed reports remain available.
  if (report.callStatus && report.callStatus !== completed && !data.signatures) return null
  const number = report.serial || ticket.id

  async function getPdf(print) {
    const [current, saved, { createReportPdf }] = await Promise.all([
      request('/tickets/' + encodeURIComponent(ticket.id)),
      loadServiceReport(ticket.id),
      import('./reportPdf.js'),
    ])
    if (current.editVersion !== ticket.editVersion) {
      throw new Error('Ticket changed. Reopen it before preparing the PDF.')
    }
    if (saved.version !== data.version || !saved.report) {
      refresh()
      throw new Error('The report changed. Check the updated report and try again.')
    }

    const { signatures, snapshot } = saved
    const report = signatures ? saved.report : saved.report.amc && saved.amc
      ? { ...saved.report, amc: saved.amc } : withServiceReportTerms(saved.report)
    const amounts = pricedAmounts(report, current.advanceAmount)
    if (!amounts) throw new Error('Check the saved report charges before preparing the PDF.')
    if (signatures && JSON.stringify(reportView(current, report, amounts)) !== JSON.stringify(snapshot)) {
      throw new Error('The saved signatures do not match this report. Reopen the ticket and check the report.')
    }
    const pdf = createReportPdf(current, report, amounts, signatures?.customer, signatures?.engineer)
    if (print) (await pdf.getStream()).setOpenActionAsPrint()
    return pdf.getBlob()
  }

  return (
    <SavedTicketDocument
      title="Saved service report"
      icon={ClipboardCheck}
      number={number}
      date={report.date}
      signed={data.signatures?.customer && data.signatures.engineer}
      kind="Report"
      filename={'Service-Report-' + number.replace(/[^\w.-]+/g, '-') + '.pdf'}
      getPdf={getPdf}
    />
  )
}
