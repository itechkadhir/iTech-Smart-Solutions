import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ClipboardList,
  Download,
  FileText,
  IndianRupee,
  Info,
  Mail,
  Printer,
  Save,
  Wrench,
} from 'lucide-react'
import SignatureSection from './signing/SignatureSection.jsx'
import EngineerSignature from './signing/EngineerSignature.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import { contactFields, TicketFields } from './TicketFields.jsx'
import AcceptedCharges from './AcceptedCharges.jsx'
import ReportCharges from './ReportCharges.jsx'
import { pricedAmounts, priceValue, reportPricing } from './reportPricing.js'
import { withServiceReportTerms } from './serviceReportTerms.js'
import { warrantyVersion } from './warrantyTerms.js'
import { coverageNote, isAmc, unverifiedAmc } from './amcCoverage.js'
import { loadServiceReport, saveServiceReport, useRead } from './useRecords.js'
import { reportView } from './signing/reportView.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { serviceLabel, reportServiceType } from '../../shared/recordOptions.mjs'
import ProductReceipt from './ProductReceipt.jsx'
import { ReportEmail } from './SignedDelivery.jsx'
import {
  atCenter,
  cancelled,
  escalated,
  CallNotes,
  CallStatus,
  ReceiptStatus,
  ReportSummary,
} from './CallWorkflow.jsx'
import './ServiceReport.css'

const defaultEngineer = 'R. Kadhirvelan'
const loadPdf = () => import('./reportPdf.js')
const preparePdf = () => loadPdf().catch(() => {})
const addressFields = [['name', 'Company name'], ...contactFields]
const customerFields = [...addressFields, ['issue', 'Problem reported by the customer']]
const projectFields = [...addressFields, ['issue', 'Customer Requirement']]

function initialReport(ticket, saved) {
  return {
    date: ticket.date.toLocaleDateString('sv-SE'),
    serial: ticket.id,
    product: [ticket.product, ticket.brand, ticket.model].filter(Boolean).join(' '),
    serviceType: saved.ticketServiceType ?? reportServiceType(ticket.requestType),
    whatsapp: saved.whatsapp ?? '',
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
      .then((data) => {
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
              <button type="button" onClick={() => setFailed(false)}>
                Retry
              </button>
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
      onSaved={(state) => {
        setSaved(state)
        if (state.report.serviceType !== saved.report?.serviceType) onServiceTypeChange?.()
      }}
      onClose={onClose}
    />
  )
}

function ReportEditor({ ticket, saved, onSaved, onClose }) {
  const [report, setReport] = useState(
    () => {
      const original = saved.report ?? initialReport(ticket, saved)
      const draft = saved.signatures ? original : withServiceReportTerms(original)
      if (isAmc(draft.serviceType) && !saved.signatures) {
        const amc = saved.amc ?? unverifiedAmc()
        return JSON.stringify(draft.amc) === JSON.stringify(amc) ? draft : { ...draft, amc }
      }
      return draft.serviceType === 'Warranty' && !draft.warrantyVersion && !saved.signatures
        ? { ...draft, warrantyVersion } : draft
    },
  )
  const [rating, setRating] = useState(saved.report?.rating)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const version = useRef(saved.version)
  const saving = useRef(false)
  const revision = useRef(0)
  const signedUrls = useRef(new Set())
  const printButton = useRef(null)
  const pricing = reportPricing(report, ticket.products)
  const amounts = pricedAmounts(report, ticket.advanceAmount)
  const [productEditor, setProductEditor] = useState(null)
  const blocked = Boolean(busy || productEditor)
  const dirty = report !== saved.report
  const initial = useRef(report)
  const { close } = useDiscardGuard(onClose, Boolean(productEditor) || (dirty && report !== initial.current))
  const snapshot = reportView(ticket, report, amounts)
  const signatures =
    !dirty && saved.signatures && JSON.stringify(snapshot) === JSON.stringify(saved.snapshot)
      ? saved.signatures
      : null
  const ink = signatures?.customer
  const engineerInk = signatures?.engineer
  const receipt = report.callStatus === atCenter
  const notes = report.callStatus === cancelled || report.callStatus === escalated
  const service = !receipt && !notes
  // A signed report from before status routing must still be viewable and printable.
  const showReport = service || Boolean(signatures)
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const receiptState = useRead('/tickets/' + encodeURIComponent(ticket.id) + '/receipt', {
    enabled: receipt,
  })
  const [expanded, setExpanded] = useState(!amounts)
  const fullPricing = service || expanded
  const engineer = report.engineer === 'other' ? report.otherEngineer : report.engineer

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
    if (receiptOpen || emailOpen) return
    function printShortcut(event) {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'p') return
      event.preventDefault()
      if (!event.repeat) printButton.current?.click()
    }

    window.addEventListener('keydown', printShortcut)
    return () => window.removeEventListener('keydown', printShortcut)
  }, [receiptOpen,emailOpen])

  const withRating = rating ? { ...report, rating } : report
  async function persist(role, input) {
    if (saving.current) throw new Error('A save is in progress. Please try again.')
    saving.current = true
    try {
      const nextRating = input?.rating ?? rating
      const state = await saveServiceReport(ticket.id, {
        version: version.current,
        report: nextRating ? { ...report, rating: nextRating } : report,
        ...(role && { role, input, snapshot }),
      })
      version.current = state.version
      setRating(nextRating)
      // Keep the editor reference stable so signing does not disconnect a live transfer.
      onSaved({ ...state, report })
      if (input === null && !state.signatures && isAmc(report.serviceType) && !report.amc)
        setReport({ ...report, amc: state.amc ?? unverifiedAmc() })
    } finally {
      saving.current = false
    }
  }

  function receiveCustomerSignature(state) {
    if (saving.current || dirty || version.current !== saved.version) return
    version.current = state.version
    setRating(state.report.rating)
    setReport(state.report)
    onSaved(state)
  }

  async function sign(role, input) {
    setBusy('sign')
    setError('')
    try {
      await persist(role, input)
    } finally {
      setBusy('')
    }
  }

  async function runAction(action) {
    if (!amounts || blocked) return
    if (
      notes &&
      action === 'save' &&
      (report.callStatus === cancelled
        ? !report.cancellationReason?.trim()
        : !report.escalationReason?.trim() || !report.nextSteps?.trim())
    ) {
      setError(
        report.callStatus === cancelled
          ? 'Enter the cancellation reason.'
          : 'Enter the reason and next steps.',
      )
      return
    }
    const startedAt = revision.current
    const print = action === 'print'
    const preview = action === 'preview'
    const display = print || preview
    if (
      !display &&
      dirty &&
      saved.signatures &&
      (!service || report.callStatus !== saved.report?.callStatus) &&
      !window.confirm('Saving these changes will clear the signatures on the service report. Continue?')
    )
      return
    // Open during the click so popup blockers allow the PDF viewer.
    const viewer = display ? window.open('', '_blank') : null
    if (display && !viewer) {
      setError(
        preview
          ? 'Allow pop-ups to preview the service report.'
          : 'Allow pop-ups to print, or save the PDF and print it from your device.',
      )
      return
    }

    setError('')
    setBusy(action)
    try {
      if (!display && dirty) {
        await persist()
      }
    } catch (reason) {
      setError('Report not saved. ' + reason.message)
      setBusy('')
      return
    }

    try {
      if (action === 'receipt') {
        setReceiptOpen(true)
        return
      }
      if (action === 'save') return
      const start = performance.now()
      const { createReportPdf } = await loadPdf()
      const render = performance.now()
      performance.measure('report.load', { start, end: render })
      const pdf = createReportPdf(ticket, withRating, amounts, ink, engineerInk)
      const serial = (report.serial || ticket.id).replace(/[^\w.-]+/g, '-')
      const filename = `Service-Report-${serial}.pdf`
      if (ink || engineerInk || preview) {
        // Release temporary PDF URLs when the report changes or closes.
        if (print) (await pdf.getStream()).setOpenActionAsPrint()
        const blob = await pdf.getBlob()
        if (!printButton.current || startedAt !== revision.current) {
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
    if (saving.current) return
    if (name === 'callStatus' && !amounts && fullPricing) setExpanded(true)
    revision.current++
    setError('')
    setReport((previous) => {
      const next = withServiceReportTerms({ ...previous, [name]: value })
      if (next.serviceType === 'Warranty') next.warrantyVersion = warrantyVersion
      else delete next.warrantyVersion
      if (isAmc(next.serviceType)) next.amc = saved.amc ?? unverifiedAmc()
      else delete next.amc
      if (name === 'pricing') {
        next.charges = priceValue(value.service, false)
        next.includeGST = false
      }
      return saved.report && JSON.stringify(next) === JSON.stringify(saved.report) ? saved.report : next
    })
  }

  function update(event) {
    const { name, value, type, checked } = event.target
    updateField(name, type === 'checkbox' ? checked : value)
  }

  function field(name) {
    return { name, value: report[name] ?? '', onChange: update }
  }

  return (
    <CustomerDialog
      className="service-report call-workflow"
      title="Service Report"
      icon={ClipboardList}
      saving={Boolean(busy)}
      onClose={close}
    >
      <div className="report-editor" data-customer-type={ticket.type}>
        <ReportSummary ticket={ticket} report={report}>
          <div className="report-grid">
            <label>
              Report date
              <input type="date" {...field('date')} />
            </label>
            <label>
              Service report number
              <input {...field('serial')} />
            </label>
            <label>
              Report time
              <input type="time" {...field('time')} />
            </label>
            <label>
              WhatsApp number
              <input type="tel" maxLength={50} {...field('whatsapp')} />
            </label>
          </div>

          <TicketFields
            title={'Address details · Ticket ' + ticket.id}
            ticket={ticket}
            fields={report.serviceType === 'Project' ? projectFields : customerFields}
          />
        </ReportSummary>

        <section className="call-panel">
          <h3>
            <Wrench />
            Service details
          </h3>
          <div className="report-grid">
            <label>
              Service product description
              <input {...field('product')} />
            </label>
            <label>
              Type of service call
              <input readOnly value={serviceLabel(report.serviceType)} />
            </label>
            {report.amc && (
              <div className="full">
                <strong>AMC Number · {report.amc.number || 'Not recorded'}</strong>
                <p>{coverageNote(report.amc, report.date)}</p>
              </div>
            )}
            <label>
              Action taken by the service engineer
              <textarea rows="1" {...field('action')} />
            </label>
            <label>
              Service engineer&apos;s recommendation
              <textarea rows="1" {...field('recommendation')} />
            </label>
          </div>
        </section>
        <CallStatus
          project={report.serviceType === 'Project'}
          value={report.callStatus}
          disabled={Boolean(busy)}
          onChange={(value) => updateField('callStatus', value)}
        />
        <div className="call-bottom">
          <section className="call-panel">
            <h3>
              <IndianRupee />
              Charges details
              {!service && !report.acceptedQuote && (
                <button
                  type="button"
                  aria-expanded={fullPricing}
                  disabled={expanded && !amounts}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? 'Hide details' : 'Tax & products'}
                </button>
              )}
            </h3>
            <div className="report-grid">
              {report.acceptedQuote ? (
                <AcceptedCharges report={report} ticket={ticket} amounts={amounts} signed={Boolean(saved.signatures)}
                  busy={Boolean(busy)} editor={productEditor} setEditor={setProductEditor}
                  onChange={items => updateField('reportProducts', items)} />
              ) : fullPricing ? (
                <ReportCharges
                  pricing={pricing}
                  amounts={amounts}
                  onChange={(value) => updateField('pricing', value)}
                />
              ) : (
                <label>
                  Service charges (₹)
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    aria-invalid={!amounts}
                    value={priceValue(pricing.service, false)}
                    onChange={(event) =>
                      updateField('pricing', {
                        ...pricing,
                        service: {
                          ...pricing.service,
                          inclusive: false,
                          price: event.target.value,
                        },
                      })
                    }
                  />
                </label>
              )}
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
              {!fullPricing && !amounts && (
                <p role="alert">Enter a non-negative charge with up to two decimal places.</p>
              )}
            </div>
          </section>
          {receipt && <ReceiptStatus {...receiptState} />}
          {notes && <CallNotes status={report.callStatus} field={field} />}
          {showReport && (
            <div className="call-report-tools">
              {!service && <strong>Previously signed Service Report</strong>}
              <details>
                <summary>{report.amc ? 'AMC' : report.warrantyVersion ? 'Warranty' : 'Service'} Terms and Conditions</summary>
                <ol>
                  {snapshot.terms.map(({ title, description }, index) => (
                    <li key={index}>
                      <strong>{title}:</strong> {description}
                    </li>
                  ))}
                </ol>
              </details>
              {rating && (
                <p>
                  Customer rating{' '}
                  <span aria-label={rating + ' out of 5 stars'}>
                    {'★'.repeat(rating)}
                    {'☆'.repeat(5 - rating)}
                  </span>{' '}
                  ({rating}/5)
                </p>
              )}
              <EngineerSignature
                report={report}
                ink={engineerInk}
                onSign={sign}
                busy={blocked}
                valid={Boolean(amounts)}
              />
              <SignatureSection
                version={saved.version}
                onRemoteSignature={receiveCustomerSignature}
                onSign={sign}
                ticket={ticket}
                report={report}
                amounts={amounts}
                dirty={dirty}
                ink={ink}
                onPreview={() => runAction('preview')}
                busy={blocked}
              />
              {service && (
                <p>Save Report stores the details for this ticket. Save PDF also downloads a copy.</p>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="report-actions">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">
            {productEditor ? 'Apply or cancel the product changes first.' : receipt ? (
              <>
                <Info size={17} />
                Both signatures are required on the Product Receipt.
              </>
            ) : notes ? (
              dirty ? (
                'Status not saved'
              ) : (
                'Status saved'
              )
            ) : dirty ? (
              'Report not saved'
            ) : (
              'Report saved'
            )}
          </p>
        )}
        <button type="button" disabled={Boolean(busy)} onClick={close}>
          Back to tickets
        </button>
        {showReport && (
          <>
            <button
              type="button"
              ref={printButton}
              onFocus={preparePdf}
              onPointerEnter={preparePdf}
              className="secondary"
              disabled={!amounts || blocked}
              onClick={() => runAction('print')}
            >
              <Printer size={17} aria-hidden="true" />
              Print
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!amounts || blocked}
              onFocus={preparePdf}
              onPointerEnter={preparePdf}
              onClick={() => runAction('pdf')}
            >
              <Download size={17} aria-hidden="true" />
              {busy === 'pdf' ? 'Preparing…' : 'Save PDF'}
            </button>
          </>
        )}
        {service && (
          <button type="button" className="secondary" disabled={blocked || !ink || !engineerInk}
            title={ink && engineerInk ? 'Email the signed PDF' : 'Save both signatures to email the report'}
            onClick={() => setEmailOpen(true)}>
            <Mail size={17}/> Email Service Report
          </button>
        )}
        {receipt ? (
          <button
            type="button"
            className="primary"
            disabled={!receiptState.data || !amounts || blocked}
            onClick={() => runAction('receipt')}
          >
            Open Product Receipt <ArrowRight size={17} />
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={!amounts || blocked || !dirty}
            onClick={() => runAction('save')}
          >
            <Save size={17} aria-hidden="true" />
            {busy === 'save' ? 'Saving…' : notes ? 'Save Status' : 'Save Report'}
          </button>
        )}
      </div>
      {emailOpen && <ReportEmail ticket={ticket} report={report} version={saved.version} onClose={()=>setEmailOpen(false)} />}
      {receiptOpen && (
        <ProductReceipt
          id={ticket.id}
          initial={
            receiptState.data.receipt.number
              ? receiptState.data
              : {
                  ...receiptState.data,
                  receipt: {
                    ...receiptState.data.receipt,
                    engineer,
                    whatsapp: report.whatsapp || receiptState.data.receipt.whatsapp,
                  },
                }
          }
          onClose={() => {
            setReceiptOpen(false)
            receiptState.retry()
          }}
        />
      )}
    </CustomerDialog>
  )
}
