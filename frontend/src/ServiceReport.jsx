import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Printer, Save } from 'lucide-react'
import SignatureSection from './signing/SignatureSection.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import OptionPopup from './OptionPopup.jsx'
import { contactFields, TicketFields } from './TicketFields.jsx'
import ReportCharges from './ReportCharges.jsx'
import { pricedAmounts, priceValue, reportPricing } from './reportPricing.js'
import { displayTerms } from './serviceTerms.js'
import { loadReportStamp, loadServiceReport, saveServiceReport } from './useRecords.js'
import { serviceCallTypes } from '../../shared/recordOptions.mjs'
import { reportTicket } from './tickets.js'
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
  const [correction, setCorrection] = useState()
  const [failed, setFailed] = useState(false)
  const version = useRef(null)

  useEffect(() => {
    if (failed) return
    // Keep PDF actions available if a deployment replaces this build while the report is open.
    preparePdf()
    const controller = new AbortController()
    loadServiceReport(ticket, controller.signal, value => {
      if (!controller.signal.aborted) version.current = value
    }, reason => {
      if (!controller.signal.aborted) setCorrection(reason)
    })
      .then(data => {
        if (!controller.signal.aborted) setSaved(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [ticket, failed])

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
      correction={correction}
      version={version}
      onReloadFailed={() => {
        setSaved(undefined)
        setFailed(true)
      }}
      onSaved={report => {
        setCorrection(undefined)
        setSaved(report)
        if (report.serviceType !== saved?.serviceType) onServiceTypeChange?.()
      }}
      onClose={onClose}
    />
  )
}

function ReportEditor({ ticket: currentTicket, saved, correction, version, onSaved, onReloadFailed, onClose }) {
  const ink = saved?.signed
  const ticket = reportTicket(currentTicket, ink)
  const [initial] = useState(() => saved ?? initialReport(ticket))
  const [draft, setReport] = useState(initial)
  const report = ink ? saved : draft
  const rating = report.rating
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const engineerStrokes = useRef([])
  const [stamp, setStamp] = useState(null)
  const signedUrls = useRef(new Set())
  const printButton = useRef(null)
  const pricing = ink?.pricing ?? reportPricing(report, ticket.products)
  const amounts = ink ? ink.snapshot.amounts : pricedAmounts(report, ticket.advanceAmount)
  const dirty = report !== saved
  const locked = Boolean(ink) || busy === 'sign'
  const Grid = locked ? 'fieldset' : 'div'
  // A new report can be saved immediately, even before the first edit.
  function hasChanges() {
    return dirty && JSON.stringify(report) !== JSON.stringify(saved ?? initial)
  }

  function closeReport() {
    if (hasChanges() && !window.confirm('Discard unsaved service report changes?')) return false
    onClose()
  }

  useEffect(() => {
    if (!dirty) return
    const previous = window.location.href
    function navigate(event) {
      const destination = event.destination
      if (destination && (!destination.sameDocument || !event.cancelable)) return
      if ((destination?.url ?? window.location.href) === previous) return
      if (!busy && closeReport() !== false) return
      if (destination) event.preventDefault()
      else {
        event.stopImmediatePropagation()
        window.history.replaceState(window.history.state, '', previous)
      }
    }
    function warn(event) {
      if (!hasChanges()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    window.navigation?.addEventListener('navigate', navigate)
    if (!window.navigation) window.addEventListener('popstate', navigate, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.navigation?.removeEventListener('navigate', navigate)
      window.removeEventListener('popstate', navigate, true)
    }
  })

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

  function savedVersion(value) {
    version.current = value
  }

  async function confirmSignature(commit) {
    setBusy('sign')
    setError('')
    try {
      await commit()
      // Both signing methods reopen the committed copy, including the server timestamp.
      try {
        const signed = await loadServiceReport(currentTicket, undefined, savedVersion)
        if (!signed?.signed) throw new Error('Missing signature')
        onSaved(signed)
      } catch {
        onReloadFailed()
      }
    } finally {
      setBusy('')
    }
  }

  async function toggleStamp() {
    if (!ink || busy) return
    setError('')
    if (stamp) {
      setStamp(null)
      return
    }
    setBusy('stamp')
    try {
      setStamp(await loadReportStamp(currentTicket.id, version.current))
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy('')
    }
  }

  async function runAction(action) {
    if (!amounts || busy) return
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
        await saveServiceReport(ticket.id, report, version.current, savedVersion)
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
      const pdf = await createReportPdf(ticket, report, amounts, ink, stamp, engineerStrokes.current)
      const serial = (report.serial || ticket.id).replace(/[^\w.-]+/g, '-')
      const filename = `Service-Report-${serial}.pdf`
      if (preview || (ink && print)) {
        // Release temporary PDF URLs when the report changes or closes.
        if (print) (await pdf.getStream()).setOpenActionAsPrint()
        const blob = await pdf.getBlob()
        const url = URL.createObjectURL(blob)
        const urls = signedUrls.current
        urls.add(url)
        setTimeout(() => {
          if (urls.delete(url)) URL.revokeObjectURL(url)
        }, 60000)
        viewer.location.replace(url)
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
    if (locked || report[name] === value) return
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
      onClose={closeReport}
    >
      <div className="report-editor">
        <Grid className="report-grid" disabled={locked}>
          <label>
            Report date
            <input type="date" {...field('date')} />
          </label>
          <label>
            Serial number
            <input {...field('serial')} />
          </label>
        </Grid>

        <TicketFields
          title={'Customer details · Job ' + ticket.id}
          ticket={ticket}
          fields={customerFields}
        />

        <h3>Service details</h3>
        <Grid className="report-grid" disabled={locked}>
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
        </Grid>

        <h3>Charges and service engineer</h3>
        <Grid className="report-grid" disabled={locked}>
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
        </Grid>
        <details>
          <summary>Service Terms and Conditions</summary>
          <ol>
            {displayTerms(ink?.snapshot.terms).map(({ title, description }) => (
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
          onSign={confirmSignature}
          engineerStrokes={engineerStrokes}
          stamp={stamp}
          onStamp={toggleStamp}
          savedCorrection={dirty || ink ? undefined : correction}
          version={version}
          ticket={ticket}
          report={report}
          amounts={amounts}
          dirty={dirty}
          onPreview={() => runAction('preview')}
          busy={Boolean(busy)}
        />
        {!ink && <p>Save Report stores the details for this ticket. Save PDF also downloads a copy.</p>}
      </div>
      <div className="report-actions">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">{ink ? 'Signed report · Locked' : dirty ? 'Report not saved' : 'Report saved'}</p>
        )}
        <button type="button" disabled={Boolean(busy)} onClick={closeReport}>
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
