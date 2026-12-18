import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Printer, Save } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { contactFields, TicketFields } from './TicketFields.jsx'
import { reportAmounts } from './reportAmounts.js'
import { serviceTerms } from './serviceTerms.js'
import { loadServiceReport, saveServiceReport } from './useRecords.js'
import './ServiceReport.css'

const defaultEngineer = 'R. Kadhirvelan'
const defaultServiceType = 'On-Call Service'
const customerFields = [
  ['name', 'Company name'],
  ...contactFields,
  ['issue', 'Problem reported by the customer'],
]

function initialReport(ticket) {
  return {
    date: ticket.date.toLocaleDateString('sv-SE'),
    serial: ticket.id,
    product: [ticket.product, ticket.brand, ticket.model].filter(Boolean).join(' '),
    serviceType: defaultServiceType,
    action: '',
    recommendation: '',
    charges: '',
    includeGST: false,
    engineer: defaultEngineer,
    otherEngineer: '',
  }
}

function Charges({ report, amounts, onChange }) {
  return (
    <>
      <label>
        Charges (₹)
        <input
          name="charges"
          inputMode="decimal"
          placeholder="0.00"
          value={report.charges}
          onChange={onChange}
          aria-invalid={!amounts}
          aria-describedby={!amounts ? 'charges-error' : undefined}
        />
      </label>
      <label className="gst-option">
        <input
          type="checkbox"
          name="includeGST"
          checked={report.includeGST}
          onChange={onChange}
        />
        Add 18% GST
      </label>
      {amounts ? (
        <output className="report-total">
          {amounts.gst && <span>GST (18%) {amounts.gst}</span>}
          <strong>Total amount {amounts.total || '—'}</strong>
          {amounts.words}
        </output>
      ) : (
        <p role="alert" id="charges-error">
          Enter a non-negative amount with up to two decimal places.
        </p>
      )}
    </>
  )
}

export default function ServiceReport({ ticket, onClose }) {
  const [saved, setSaved] = useState(undefined)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (failed) return
    const controller = new AbortController()
    loadServiceReport(ticket.id, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setSaved(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [ticket.id, failed])

  if (saved === undefined) {
    return (
      <CustomerDialog
        className="service-report"
        title="Service Report"
        icon={FileText}
        onClose={onClose}
      >
        <div className="report-editor">
          {failed ? (
            <>
              <p role="alert">Could not load the report. Check the local API and try again.</p>
              <button type="button" onClick={() => setFailed(false)}>Retry</button>
            </>
          ) : (
            <p role="status">Loading report…</p>
          )}
        </div>
      </CustomerDialog>
    )
  }

  return (
    <ReportEditor
      ticket={ticket}
      saved={saved}
      onSaved={setSaved}
      onClose={onClose}
    />
  )
}

function ReportEditor({ ticket, saved, onSaved, onClose }) {
  const [report, setReport] = useState(() => saved ?? initialReport(ticket))
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const printButton = useRef(null)
  const amounts = reportAmounts(report.charges, report.includeGST)
  const dirty = report !== saved

  useEffect(() => {
    function printShortcut(event) {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'p') return
      event.preventDefault()
      if (!event.repeat) printButton.current?.click()
    }

    window.addEventListener('keydown', printShortcut)
    return () => window.removeEventListener('keydown', printShortcut)
  }, [])

  async function runAction(action) {
    if (!amounts || busy) return
    const print = action === 'print'
    // Open during the click so popup blockers allow the PDF viewer.
    const viewer = print ? window.open('', '_blank') : null
    if (print && !viewer) {
      setError('Allow pop-ups to print, or save the PDF and print it from your device.')
      return
    }

    setError('')
    setBusy(action)
    try {
      if (!print && dirty) {
        await saveServiceReport(ticket.id, report)
        onSaved(report)
      }
    } catch (reason) {
      setError('Report not saved. ' + reason.message)
      setBusy('')
      return
    }

    try {
      if (action === 'save') return
      const { createReportPdf } = await import('./reportPdf.js')
      const pdf = createReportPdf(ticket, report, amounts)
      if (viewer) {
        await pdf.print(viewer)
      } else {
        const serial = (report.serial || ticket.id).replace(/[^\w.-]+/g, '-')
        await pdf.download(`Service-Report-${serial}.pdf`)
      }
    } catch {
      viewer?.close()
      setError('Could not prepare the PDF. Please try again.')
    } finally {
      setBusy('')
    }
  }

  function update(event) {
    const { name, value, type, checked } = event.target
    setError('')
    setReport(previous => ({
      ...previous,
      [name]: type === 'checkbox' ? checked : value,
    }))
  }

  function field(name) {
    return { name, value: report[name], onChange: update }
  }

  return (
    <CustomerDialog
      className="service-report"
      title="Service Report"
      icon={FileText}
      saving={Boolean(busy)}
      onClose={onClose}
    >
      <div className="report-editor">
        <div className="report-grid">
          <label>
            Report date
            <input type="date" {...field('date')} />
          </label>
          <label>
            Serial number
            <input {...field('serial')} />
          </label>
        </div>

        <TicketFields
          title={'Customer details · Job ' + ticket.id}
          ticket={ticket}
          fields={customerFields}
        />

        <h3>Service details</h3>
        <div className="report-grid">
          <label>
            Service product description
            <input {...field('product')} />
          </label>
          <label>
            Type of service call
            <select {...field('serviceType')}>
              {report.serviceType !== defaultServiceType && (
                <option hidden value={report.serviceType}>
                  {report.serviceType || 'Not specified'}
                </option>
              )}
              <option>{defaultServiceType}</option>
            </select>
          </label>
          <label className="report-wide">
            Action taken by the service engineer
            <textarea rows="3" {...field('action')} />
          </label>
          <label className="report-wide">
            Recommended action
            <textarea rows="2" {...field('recommendation')} />
          </label>
        </div>

        <h3>Charges and service engineer</h3>
        <div className="report-grid">
          <Charges
            report={report}
            amounts={amounts}
            onChange={update}
          />
          <label>
            Service engineer
            <select {...field('engineer')}>
              <option>{defaultEngineer}</option>
              <option value="other">Other</option>
            </select>
          </label>
          {report.engineer === 'other' && (
            <label>
              Engineer name
              <input {...field('otherEngineer')} />
            </label>
          )}
        </div>
        <details>
          <summary>Service Terms and Conditions</summary>
          <ol>
            {serviceTerms.map(({ title, description }) => (
              <li key={title}>
                <strong>{title}:</strong> {description}
              </li>
            ))}
          </ol>
        </details>
        <p>Save Report stores the details for this ticket. Save PDF also downloads a copy.</p>
      </div>
      <div className="report-actions">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">{dirty ? 'Report not saved' : 'Report saved'}</p>
        )}
        <button type="button" disabled={Boolean(busy)} onClick={onClose}>
          Back to tickets
        </button>
        <button
          type="button"
          ref={printButton}
          className="secondary"
          disabled={!amounts || Boolean(busy)}
          onClick={() => runAction('print')}
        >
          <Printer size={17} aria-hidden="true" />
          Print
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!amounts || Boolean(busy)}
          onClick={() => runAction('pdf')}
        >
          <Download size={17} aria-hidden="true" />
          {busy === 'pdf' ? 'Preparing…' : 'Save PDF'}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!amounts || Boolean(busy) || !dirty}
          onClick={() => runAction('save')}
        >
          <Save size={17} aria-hidden="true" />
          {busy === 'save' ? 'Saving…' : 'Save Report'}
        </button>
      </div>
    </CustomerDialog>
  )
}
