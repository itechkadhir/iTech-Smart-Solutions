import { useRef, useState } from 'react'
import { ExternalLink, FileText, Package, PenLine, Star, Ticket } from 'lucide-react'
import { requestLabel, serviceLabel, ticketAmountFields } from '../../../shared/recordOptions.mjs'
import { serviceReportTerms } from '../serviceReportTerms.js'
import { serviceTerms } from '../serviceTerms.js'
import { warrantyTerms } from '../warrantyTerms.js'
import { amcTerms } from '../amcTerms.js'
import { coverageNote, amcConsent } from '../amcCoverage.js'
import logo from '../assets/itech-smart.png'
import SignaturePad from './SignaturePad.jsx'
import './customer.css'

function ServiceRating() {
  const [rating, setRating] = useState(0)
  return (
    <div role="radiogroup" aria-label="Service rating" className="service-rating">
      <span>Service rating (optional)</span>
      <div>
        {[1, 2, 3, 4, 5].map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="rating"
              value={value}
              checked={rating === value}
              aria-label={value === 1 ? '1 star' : value + ' stars'}
              onChange={() => setRating(value)}
            />
            <Star aria-hidden="true" fill={value <= rating ? 'currentColor' : 'none'} />
          </label>
        ))}
        {rating > 0 && (
          <button type="button" onClick={() => setRating(0)}>
            Clear rating
          </button>
        )}
      </div>
    </div>
  )
}

function Report({ data }) {
  const { ticket, report, amounts, terms } = data.snapshot
  const rows = [
    ['Service type', serviceLabel(report.serviceType)],
    ['Product', report.product],
    ['Issue', ticket.issue],
    ['Action taken', report.action],
    ['Service report number', report.serial],
    ...(report.amc ? [
      ['AMC number', report.amc.number || 'Not recorded'],
      ['AMC coverage', coverageNote(report.amc, report.date)],
    ] : []),
    ['Service date', report.date],
    ['Report time', report.time],
    ['Contact person', ticket.contact],
    ['Address', ticket.address],
    ['Mobile', ticket.mobile],
    ['WhatsApp number', report.whatsapp],
    ['Email', ticket.email],
    ["Service engineer's recommendation", report.recommendation],
    ['Status of the service call', report.callStatus],
    ...(amounts.quotation ? [['Accepted quotation', amounts.quotation]] : []),
    ...(amounts.lines ?? []).map((line) => [
      line.name,
      line.quantity + ' × ' + line.unit + (!amounts.quotation && line.rates ? ' + ' + line.rates : '') + ' = ' + line.total,
    ]),
    ...(amounts.discount ? [['Subtotal', amounts.subtotal], ['Discount', amounts.discount]] : []),
    [amounts.lines ? 'Before tax' : 'Charges', amounts.base],
    ...(amounts.taxes ?? []),
    ['Total amount', amounts.total],
    ['Rupees in words', amounts.words],
    ['Advance amount', amounts.advance],
    ['Balance amount', amounts.balance],
    ['Service engineer name', report.engineer],
  ]
  return (
    <>
      <div className="review-card">
        <h2>
          <Package />
          Service Report
        </h2>
        <dl>
          {rows
            .filter(([, value]) => value)
            .map(([label, value], index) => (
              <div key={index}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </div>
      <p>
        Your signature will be saved with this service report and visible to staff who can view it.
        {data.expiresAt &&
          ' Link expires ' + data.expiresAt.slice(0, 16) + (data.persistent ? ' UTC.' : ' UTC or when the report closes.')}
      </p>
      <ServiceTerms terms={terms} serviceReport={report.serviceReportVersion} warranty={report.warrantyVersion} amc={report.amc} />
    </>
  )
}

function ServiceTerms({ terms, warranty, amc, serviceReport }) {
  // The tab only loads bundled clauses. If the server and browser versions
  // differ, keep the reviewed snapshot on screen instead of substituting text.
  const bundled = amc ? amcTerms : warranty ? warrantyTerms : serviceReport ? serviceReportTerms : serviceTerms
  const label = amc ? 'Click here to read AMC Terms and Conditions' : 'Click Here to Read Terms and Conditions'
  if (
    terms.length !== bundled.length ||
    terms.some(
      ({ title, description }, index) =>
        title !== bundled[index].title || description !== bundled[index].description,
    )
  ) {
    return (
      <details className="review-card">
        <summary>{label}</summary>
        <ol>
          {terms.map(({ title, description }, index) => (
            <li key={index}>
              <strong>{title}: </strong>
              {description}
            </li>
          ))}
        </ol>
      </details>
    )
  }
  return (
    <a
      className="review-terms"
      href={amc ? '?terms=amc' : warranty ? '?terms=warranty' : serviceReport ? '?terms=service#report' : '?terms=service'}
      target="_blank"
      rel="noopener noreferrer"
    >
      <FileText />
      {label}
      <ExternalLink size={19} />
    </a>
  )
}

function Identity({ customer, number }) {
  const initials = customer
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
  return (
    <div className="review-identity">
      <span>{initials}</span>
      {customer}
      {number && (
        <strong>
          <Ticket size={18} />
          {number}
        </strong>
      )}
    </div>
  )
}

function TicketSummary({ summary }) {
  const service = requestLabel(summary.requestType) === 'Service' && serviceLabel(summary.requestType)
  const renewal = summary.amcType === 'AMC Renewal'
  const rows = [
    ['Request type', requestLabel(summary.requestType)],
    ['Service type', service],
    ['Invoice number', summary.invoiceNumber],
    ['Invoice date', summary.invoiceDate],
    ['AMC type', summary.amcType],
    [renewal ? 'Previous AMC number' : 'AMC number', summary.amcNumber],
    [renewal ? 'Previous expiry date' : 'Expiry date', summary.amcExpiry],
    ...summary.products.map((line, index) => [
      'Product ' + (index + 1),
      [line.product + ' × ' + line.quantity, line.brand, line.model, line.serials?.join(', '), line.problem]
        .filter(Boolean)
        .join(' · '),
    ]),
    [service ? 'Problem or service needed' : 'Customer Requirement', summary.issue],
    [
      'Requested date and time',
      summary.promisedAt &&
        new Date(summary.promisedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'long' }),
    ],
    ...ticketAmountFields.map(([key, label]) => [label, summary[key]]),
  ]
  return (
    <>
      <p>Hello {summary.contact || summary.name || 'there'}, please review your request.</p>
      <div className="review-card">
        <h2>
          <Ticket />
          Customer acknowledgement
        </h2>
        <dl>
          {rows
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </div>
      <p>
        {summary.ticketId ? 'Your signature will be saved with this ticket and visible to staff who can view it.' :
          'If iTech creates this ticket, your signature will be saved with it and visible to staff who can view the ticket.'}
      </p>
      {summary.terms && <ServiceTerms terms={summary.terms} warranty={service === 'Warranty'} amc={service === 'AMC'} />}
    </>
  )
}

export default function SigningPage({ initialData = null, submit, agreement = false, savedTicket = false }) {
  const [data, setData] = useState(initialData)
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [correcting, setCorrecting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const strokes = useRef([])
  const pending = useRef(false)

  async function send(action, fields = {}) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await submit(action, fields)
      if (action === 'review') {
        setData(response)
        return
      }
      if (initialData) return
      strokes.current = []
      setData(null)
      setResult(
        action === 'sign'
          ? data.summary
            ? savedTicket ? 'Thank you. Your ticket approval has been saved.' : 'Thank you. You approved the request. iTech can now create your ticket.'
            : 'Thank you. Your service report has been signed successfully.'
          : 'Your correction request has been submitted. This version can no longer be signed.',
      )
      window.scrollTo(0, 0)
    } catch (err) {
      setError(
        err instanceof TypeError || err instanceof SyntaxError
          ? 'Could not reach iTech. Check your connection and try again.'
          : err.message,
      )
      setConfirming(false)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  function sign(event) {
    event.preventDefault()
    const form = event.currentTarget.elements
    const name = form.fullName.value.trim()
    if (!name) return setError('Enter your full name.')
    if (
      strokes.current.length > 100 ||
      strokes.current.reduce((sum, row) => sum + row.length, 0) > 6000
    ) {
      return setError('Signature too complex. Clear and try again.')
    }
    if (
      !strokes.current.some((stroke) =>
        stroke.some(([x, y]) => Math.hypot(x - stroke[0][0], y - stroke[0][1]) >= 10),
      )
    )
      return setError('Draw your signature before submitting.')
    if (!form.consent.checked) return setError('Please confirm your consent.')
    if (!confirming) {
      setError('')
      return setConfirming(true)
    }
    send('sign', {
      name,
      remarks: form.remarks?.value ?? '',
      ...(form.rating?.value && { rating: Number(form.rating.value) }),
      consent: true,
      strokes: strokes.current,
    })
  }

  function correct(event) {
    event.preventDefault()
    const reason = event.currentTarget.elements.reason.value.trim()
    if (!reason) return setError('Enter a correction reason.')
    send('correct', { reason })
  }

  function toggleCorrection() {
    setError('')
    setCorrecting(!correcting)
  }

  return (
    <div className="tickets signing-page">
      <section className={data ? 'panel review-panel' : 'panel'}>
        {data ? (
          <>
            {!initialData && (
              <h1>
                <PenLine />
                Review and Sign
              </h1>
            )}
            <Identity
              customer={data.summary?.name || data.snapshot?.ticket.name || 'Customer'}
              number={data.summary?.ticketId || data.snapshot?.ticket.id}
            />
          </>
        ) : (
          <>
            <img src={logo} alt="iTech Smart Solutions India (P) Ltd." />
            <p>iTech Smart Solutions India (P) Ltd.</p>
            <h1>{agreement ? 'Customer acknowledgement' : 'Service Report'}</h1>
          </>
        )}
        {result ? (
          <>
            <p role="status">{result}</p>
            <p>You can close this page or return the device to the technician.</p>
          </>
        ) : !data ? (
          <>
            <p>
              {agreement
                ? savedTicket ? 'Review your ticket details before signing.' : 'Review your request before iTech creates your ticket.'
                : 'Open your private report to check the service details, charges and terms.'}
            </p>
            <button type="button" className="primary" disabled={busy} onClick={() => send('review')}>
              {busy ? 'Opening…' : agreement ? 'Review ticket' : 'Review Service Report'}
            </button>
          </>
        ) : (
          <>
            {data.summary ? <TicketSummary summary={data.summary} /> : <Report data={data} />}
            <form autoComplete="off" onSubmit={sign} hidden={correcting}>
              <fieldset className="review-card" disabled={busy || confirming}>
                <h2>
                  <PenLine />
                  Customer E-Signature
                </h2>
                <label>
                  Customer full name
                  <input name="fullName" autoComplete="off" required maxLength={120} />
                </label>
                {!data.summary && (
                  <label>
                    Customer feedback (optional)
                    <textarea name="remarks" maxLength={2000} />
                  </label>
                )}
                {!data.summary && <ServiceRating />}
                <SignaturePad strokes={strokes} disabled={busy || confirming} />
                <label className="sign-consent">
                  <input type="checkbox" name="consent" required />
                  {data.snapshot?.report.amc ? amcConsent : data.consent}
                  {data.snapshot && !data.snapshot.report.amc &&
                    (data.snapshot.report.warrantyVersion
                      ? ' I have read and understood the warranty terms and conditions.'
                      : ' I have read and agree to the service terms and conditions.')}
                </label>
              </fieldset>
              {confirming && (
                <p role="status">
                  {data.summary
                    ? savedTicket ? 'Approve this ticket and save your signature?' : 'Confirm that iTech may create this ticket?'
                    : 'Save this service report with your signature?'}
                </p>
              )}
              <div className="actions review-actions">
                {confirming ? (
                  <button type="button" disabled={busy} onClick={() => setConfirming(false)}>
                    Go back
                  </button>
                ) : (
                  <button className="secondary" type="button" onClick={toggleCorrection}>
                    Request Correction
                  </button>
                )}
                <button className="primary" type="submit" disabled={busy}>
                  {busy ? 'Submitting…' : confirming ? 'Confirm signature' : 'Submit Signature'}
                </button>
              </div>
            </form>
            {correcting && (
              <form onSubmit={correct}>
                <label>
                  Correction reason
                  <textarea name="reason" required maxLength={2000} />
                </label>
                <div className="actions">
                  <button className="primary" type="submit" disabled={busy}>
                    Submit request
                  </button>
                  <button type="button" disabled={busy} onClick={toggleCorrection}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  )
}
