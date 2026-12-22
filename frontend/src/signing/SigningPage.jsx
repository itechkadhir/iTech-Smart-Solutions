import { useRef, useState } from 'react'
import { Star } from 'lucide-react'
import { ticketAmountFields } from '../../../shared/recordOptions.mjs'
import logo from '../assets/itech-smart.png'
import SignaturePad from './SignaturePad.jsx'
import './customer.css'

function ServiceRating() {
  const [rating, setRating] = useState(0)
  return (
    <div role="radiogroup" aria-label="Service rating" className="service-rating">
      <span>Service rating (optional)</span>
      <div>
        {[1, 2, 3, 4, 5].map(value => (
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
          <button type="button" onClick={() => setRating(0)}>Clear rating</button>
        )}
      </div>
    </div>
  )
}

function Report({ data }) {
  const { ticket, report, amounts, terms } = data.snapshot
  const rows = [
    ['Ticket ID', ticket.id],
    ['Service report number', report.serial],
    ['Service date', report.date],
    ['Company name', ticket.name],
    ['Contact person', ticket.contact],
    ['Address', ticket.address],
    ['Mobile', ticket.mobile],
    ['Email', ticket.email],
    ['Service product description', report.product],
    ['Problem reported by the customer', ticket.issue],
    ['Type of service call', report.serviceType],
    ['Action taken by the service engineer', report.action],
    ["Service engineer's recommendation", report.recommendation],
    ...(amounts.lines ?? []).map(line => [
      line.name,
      line.quantity + ' × ' + line.unit + (line.rates ? ' + ' + line.rates : '') + ' = ' + line.total,
    ]),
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
      <p>
        This temporary signature goes to the technician's open report. Only a printed or
        downloaded copy keeps it.
        {data.expiresAt &&
          ' Link expires ' +
            data.expiresAt.slice(0, 16) +
            ' UTC or when the report closes.'}
      </p>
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
      <ServiceTerms terms={terms} />
    </>
  )
}

function ServiceTerms({ terms }) {
  return (
    <>
      <h2>Service Terms and Conditions</h2>
      <ol>
        {terms.map(({ title, description }) => (
          <li key={title}>
            <strong>{title}: </strong>
            {description}
          </li>
        ))}
      </ol>
    </>
  )
}

function TicketSummary({ summary }) {
  const rows = [
    ['Customer', summary.name],
    ['Request type', summary.requestType],
    ['Type', summary.serviceCategory],
    ...summary.products.map((line, index) => [
      'Product ' + (index + 1),
      [line.product + ' × ' + line.quantity, line.brand, line.model, line.problem]
        .filter(Boolean).join(' · '),
    ]),
    ['Problem or service needed', summary.issue],
    ['Promised date and time', summary.promisedAt && new Date(summary.promisedAt)
      .toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'long' })],
    ...ticketAmountFields.map(([key, label]) => [label, summary[key]]),
  ]
  return (
    <>
      <p>Hello {summary.contact || summary.name || 'there'}, please review your request.</p>
      <dl>
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <ServiceTerms terms={summary.terms} />
      <p>If iTech creates this ticket, your signature will be saved with it and visible to staff who can view the ticket.</p>
    </>
  )
}

export default function SigningPage({ initialData = null, submit, agreement = false }) {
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
            ? 'Thank you. You approved the request. iTech can now create your ticket.'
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
      <section className="panel">
        <img src={logo} alt="iTech Smart Solutions India (P) Ltd." />
        <p>iTech Smart Solutions India (P) Ltd.</p>
        <h1>{agreement ? 'Ticket agreement' : 'Service Report'}</h1>
        {result ? (
          <>
            <p role="status">{result}</p>
            <p>You can close this page or return the device to the technician.</p>
          </>
        ) : !data ? (
          <>
            <p>{agreement
              ? 'Review your request before iTech creates your ticket.'
              : 'Open your private report to check the service details, charges and terms.'}</p>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => send('review')}
            >
              {busy ? 'Opening…' : agreement ? 'Review ticket' : 'Review Service Report'}
            </button>
          </>
        ) : (
          <>
            {data.summary ? <TicketSummary summary={data.summary} /> : <Report data={data} />}
            <form autoComplete="off" onSubmit={sign} hidden={correcting}>
              <fieldset disabled={busy || confirming}>
                <label>
                  Customer full name
                  <input name="fullName" autoComplete="off" required maxLength={120} />
                </label>
                {!data.summary && (
                  <label>
                    Remarks (optional)
                    <textarea name="remarks" maxLength={2000} />
                  </label>
                )}
                {!data.summary && <ServiceRating />}
                <SignaturePad strokes={strokes} disabled={busy || confirming} />
                <label className="sign-consent">
                  <input type="checkbox" name="consent" required />
                  {data.consent}
                </label>
              </fieldset>
              {confirming && (
                <p role="status">
                  {data.summary
                    ? 'Confirm that iTech may create this ticket?'
                    : 'Send this temporary signature to the open service report?'}
                </p>
              )}
              <div className="actions">
                <button className="primary" type="submit" disabled={busy}>
                  {busy
                    ? 'Submitting…'
                    : confirming
                      ? 'Confirm signature'
                      : 'Submit Signature'}
                </button>
                {confirming ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Go back
                  </button>
                ) : (
                  <button className="secondary" type="button" onClick={toggleCorrection}>
                    Request Correction
                  </button>
                )}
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
