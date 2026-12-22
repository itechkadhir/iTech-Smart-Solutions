import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Printer, Save } from 'lucide-react'
import SignatureSection from './signing/SignatureSection.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import OptionPopup from './OptionPopup.jsx'
import { contactFields, TicketFields } from './TicketFields.jsx'
import ReportCharges from './ReportCharges.jsx'
import { pricedAmounts, priceValue, reportPricing } from './reportPricing.js'
import { serviceTerms } from './serviceTerms.js'
import { loadServiceReport, saveReportRating, saveServiceReport } from './useRecords.js'
import { serviceCallTypes } from '../../shared/recordOptions.mjs'
import './ServiceReport.css'

const defaultEngineer = 'R. Kadhirvelan'
const defaultServiceType = serviceCallTypes[0]
const serviceOptions = serviceCallTypes.map(value => ({ value, label: value }))
const loadPdf = () => import('./reportPdf.js')
const preparePdf = () => loadPdf().catch(() => {})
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
    charges: ticket.approximateServiceCharge ?? '',
    includeGST: false,
    engineer: defaultEngineer,
    otherEngineer: '',
  }
}

export default function ServiceReport({ ticket, onClose, onServiceTypeChange }) {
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
      onSaved={report => {
        setSaved(report)
        if (report.serviceType !== saved?.serviceType) onServiceTypeChange?.()
      }}
      onClose={onClose}
    />
  )
}

function ReportEditor({ ticket, saved, onSaved, onClose }) {
  const [report, setReport] = useState(() => saved ?? initialReport(ticket))
  const [rating, setRating] = useState(saved?.rating)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  // Never include the signature in the saved report or its API payload.
  const signature = useRef(null)
  const signedUrls = useRef(new Set())
  const printButton = useRef(null)
  const pricing = reportPricing(report, ticket.products)
  const amounts = pricedAmounts(report, ticket.advanceAmount)
  const dirty = report !== saved

  useEffect(() => {
    const urls = signedUrls.current
    function release() {
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    }
    window.addEventListener('pagehide', release)
    return () => {
      release()
      window.removeEventListener('pagehide', release)
    }
  }, [report])

  useEffect(() => {
    function printShortcut(event) {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'p') return
      event.preventDefault()
      if (!event.repeat) printButton.current?.click()
    }

    window.addEventListener('keydown', printShortcut)
    return () => window.removeEventListener('keydown', printShortcut)
  }, [])

  // Rating changes must not invalidate the temporary signature.
  const withRating = rating ? { ...report, rating } : report
  async function recordRating(value) {
    if (!dirty) await saveReportRating(ticket.id, withRating, value)
    setRating(value)
  }

  async function runAction(action) {
    if (!amounts || busy) return
    const ink = signature.current
    const print = action === 'print'
    const preview = action === 'preview'
    const display = print || preview
    // Open during the click so popup blockers allow the PDF viewer.
    const viewer = display ? window.open('', '_blank') : null
    if (display && !viewer) {
      setError(preview
        ? 'Allow pop-ups to preview the service report.'
        : 'Allow pop-ups to print, or save the PDF and print it from your device.')
      return
    }

    setError('')
    setBusy(action)
    try {
      if (!display && dirty) {
        await saveServiceReport(ticket.id, withRating)
        onSaved(report)
      }
    } catch (reason) {
      setError('Report not saved. ' + reason.message)
      setBusy('')
      return
    }

    try {
      if (action === 'save') return
      const start = performance.now()
      const { createReportPdf } = await loadPdf()
      const render = performance.now()
      performance.measure('report.load', { start, end: render })
      const pdf = createReportPdf(ticket, withRating, amounts, ink)
      const serial = (report.serial || ticket.id).replace(/[^\w.-]+/g, '-')
      const filename = `Service-Report-${serial}.pdf`
      if (ink || preview) {
        // Release temporary PDF URLs when the report changes or closes.
        if (print) (await pdf.getStream()).setOpenActionAsPrint()
        const blob = await pdf.getBlob()
        if (ink !== signature.current) {
          viewer?.close()
          return
        }
        const url = URL.createObjectURL(blob)
        const urls = signedUrls.current
        urls.add(url)
        setTimeout(() => {
          if (urls.delete(url)) URL.revokeObjectURL(url)
        }, 60000)
        if (viewer) viewer.location.replace(url)
        else {
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = filename
          anchor.click()
        }
      } else if (viewer) await pdf.print(viewer)
      else await pdf.download(filename)
      performance.measure('report.' + action, { start: render })
    } catch {
      viewer?.close()
      setError('Could not prepare the PDF. Please try again.')
    } finally {
      setBusy('')
    }
  }

  function updateField(name, value) {
    if (report[name] === value) return
    signature.current = null
    setError('')
    setReport(previous => {
      if (name === 'pricing') {
        return {
          ...previous,
          pricing: value,
          charges: priceValue(value.service, false),
          includeGST: false,
        }
      }
      return { ...previous, [name]: value }
    })
  }

  function update(event) {
    const { name, value, type, checked } = event.target
    updateField(name, type === 'checkbox' ? checked : value)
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
          <OptionPopup
            label="Type of service call"
            value={report.serviceType}
            options={serviceOptions}
            onChange={value => updateField('serviceType', value)}
          />
          <label className="report-wide">
            Action taken by the service engineer
            <textarea rows="3" {...field('action')} />
          </label>
          <label className="report-wide">
            Service engineer&apos;s recommendation
            <textarea rows="2" {...field('recommendation')} />
          </label>
        </div>

        <h3>Charges and service engineer</h3>
        <div className="report-grid">
          <ReportCharges
            pricing={pricing}
            amounts={amounts}
            onChange={value => updateField('pricing', value)}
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
        {rating && (
          <p>Customer rating <span aria-label={rating + ' out of 5 stars'}>
            {'★'.repeat(rating)}{'☆'.repeat(5 - rating)}
          </span> ({rating}/5)</p>
        )}
        <SignatureSection
          onRate={recordRating}
          ticket={ticket}
          report={report}
          amounts={amounts}
          dirty={dirty}
          signature={signature}
          onPreview={() => runAction('preview')}
          busy={Boolean(busy)}
        />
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
          onFocus={preparePdf}
          onPointerEnter={preparePdf}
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
          onFocus={preparePdf}
          onPointerEnter={preparePdf}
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
