import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays,
  Check,
  CircleCheck,
  Download,
  Eye,
  FileText,
  HardHat,
  Mail,
  Package,
  Send,
  Ticket,
  User,
} from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { request } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import './SignedDelivery.css'

function Summary({ name, id, status }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
  return (
    <>
      <div className="delivery-ticket" tabIndex={-1} data-initial-focus>
        <span aria-hidden="true">{initials}</span>
        <strong>{name}</strong>
        <b>
          <Ticket size={19} />
          {id}
        </b>
        <span className="delivery-badge">{status}</span>
      </div>
      <div className="delivery-signatures">
        {[
          [User, 'Customer'],
          [HardHat, 'Engineer'],
        ].map(([Icon, role]) => (
          <div key={role}>
            <Icon />
            <div>
              <strong>{role} signature</strong>
              <span>
                <CircleCheck size={16} />
                Signed
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function Attachment({ filename, url, terms }) {
  return (
    <section className="delivery-attachment">
      <h3>
        <FileText />
        {filename || 'Preparing PDF…'}
      </h3>
      <button type="button" disabled={!url} onClick={() => window.open(url, '_blank', 'noopener')}>
        <Eye size={17} />
        Preview PDF
      </button>
      <div>
        <span>
          <Check />
          Both signatures
        </span>
        <span>
          <Check />
          {terms} terms included
        </span>
      </div>
    </section>
  )
}

export function ReportEmail({ ticket, report, version, onClose }) {
  const path = '/tickets/' + encodeURIComponent(ticket.id) + '/report/email'
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const [sent, setSent] = useState(null)
  const sending = useRef(false)
  const { close } = useDiscardGuard(onClose, changed && !sent)
  const locked = busy || Boolean(sent)
  useEffect(() => {
    const controller = new AbortController()
    let url
    async function prepare() {
      const response = await fetch('/api' + path + '/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: version }),
        signal: controller.signal,
      })
      const token = response.headers.get('X-Preview-Id')
      if (!response.ok || !token) {
        const result = await response.json().catch(() => ({}))
        throw Error(result.error || 'Unable to prepare the signed report.')
      }
      const blob = await response.blob()
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setFile({ url, token, filename: response.headers.get('X-Attachment-Name') })
    }
    const timer = setTimeout(
      () =>
        prepare().catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message)
        }),
      0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, version])

  async function send(event) {
    event.preventDefault()
    if (!file || sent || sending.current || !event.nativeEvent.submitter) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, revision: version, token: file.token }),
      })
      setSent({ ...result, to: fields.to })
    } catch (reason) {
      setError(reason.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return createPortal(
    <div className="tickets" onCancel={(event) => event.stopPropagation()}>
      <CustomerDialog
        title="Email Service Report"
        className="signed-delivery"
        icon={Mail}
        saving={busy}
        onClose={close}
      >
        <form
          onSubmit={send}
          onChange={() => setChanged(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault()
          }}
        >
          <div className="delivery-body">
            <Summary name={ticket.name} id={ticket.id} status={report.callStatus || 'Signed'} />
            <section className="delivery-fields">
              <h3>
                <Mail />
                Email details
              </h3>
              <label>
                To
                <input
                  type="email"
                  name="to"
                  maxLength={254}
                  defaultValue={ticket.email || ''}
                  readOnly={locked}
                  required
                />
              </label>
              <label>
                Cc (optional)
                <input
                  type="email"
                  name="cc"
                  maxLength={254}
                  placeholder="Add email address"
                  readOnly={locked}
                />
              </label>
              <label>
                Subject
                <input
                  name="subject"
                  defaultValue={('Signed Service Report – ' + (report.serial || ticket.id)).slice(
                    0,
                    255,
                  )}
                  maxLength={255}
                  required
                  readOnly={locked}
                />
              </label>
              <label>
                Message
                <textarea
                  name="message"
                  rows="7"
                  maxLength={10000}
                  required
                  readOnly={locked}
                  defaultValue={
                    'Dear ' +
                    (ticket.contact || ticket.name) +
                    ',\n\nPlease find your signed Service Report attached, including the ' +
                    (report.amc ? 'AMC' : report.warrantyVersion ? 'warranty' : 'service') + ' terms.\n\nRegards,\niTech Smart Solutions'
                  }
                />
              </label>
            </section>
            <Attachment filename={file?.filename} url={file?.url} terms={report.amc ? 'AMC' : report.warrantyVersion ? 'Warranty' : 'Service'} />
          </div>
          <div className="delivery-actions">
            {error && <span role="alert">{error}</span>}
            {sent && (
              <span role="status">
                Mail server accepted the report for {sent.to}.
                {sent.ccRejected ? ' The CC address was rejected.' : ''}
              </span>
            )}
            <button type="button" onClick={close} disabled={busy}>
              {sent ? 'Done' : 'Cancel'}
            </button>
            {!sent && (
              <button type="submit" className="primary" disabled={!file || busy}>
                <Send size={18} />
                {busy ? 'Sending…' : 'Send Email'}
              </button>
            )}
          </div>
        </form>
      </CustomerDialog>
    </div>,
    document.body,
  )
}

const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
})

export function ReceiptEmail({ saved, pdf, error, busy, retry, onClose, children }) {
  const { receipt, delivery, emailedAt, emailError } = saved
  const { customer, number, customerInk, engineerInk } = receipt
  const events = [
    ['Customer signed', new Date(customerInk.signedAt)],
    ['Engineer signed', new Date(engineerInk.signedAt)],
  ]
  if (emailedAt) events.push(['Email sent', new Date(emailedAt.replace(' ', 'T'))])
  events.sort((a, b) => a[1] - b[1])
  const last = day.format(events.at(-1)[1])
  const subject =
    delivery?.subject || (emailedAt ? 'iTech Product Receipt | ' : 'Signed Product Receipt – ') + number
  return (
    <CustomerDialog
      title="Product Receipt"
      className="signed-delivery product-receipt"
      icon={Package}
      saving={busy}
      onClose={onClose}
    >
      <div className="delivery-body">
        <Summary name={customer.name} id={receipt.ticketId} status="Service center" />
        <section className="delivery-fields">
          <h3>
            <Mail />
            {emailedAt && !delivery?.automatic ? 'Receipt email' : 'Automatic email'}
            <span className="delivery-badge">
              {emailedAt ? (
                <>
                  <Check size={16} />
                  Sent
                </>
              ) : busy ? (
                'Sending…'
              ) : (
                'Not sent'
              )}
            </span>
          </h3>
          <p role="status">
            {emailedAt
              ? 'The receipt was emailed after both signatures were saved.'
              : !customer.email
                ? 'No email address is recorded. Export the signed PDF to share it.'
                : emailError || 'Both signatures are saved. The signed receipt is ready to send.'}
          </p>
          <label>
            {emailedAt ? 'Sent to' : 'To'}
            <input readOnly value={customer.email || '—'} />
          </label>
          <label>
            Subject
            <input readOnly value={subject} />
          </label>
          <ol>
            {events.map(([label, time]) => (
              <li key={label}>
                <CircleCheck size={20} />
                <span>{label}</span>
                <time dateTime={time.toISOString()}>
                  {day.format(time) !== last && day.format(time) + ' · '}
                  {clock.format(time)}
                </time>
              </li>
            ))}
          </ol>
          <div className="delivery-date">
            <CalendarDays size={17} />
            {last}
          </div>
        </section>
        <Attachment
          filename={delivery?.filename || 'Product-Receipt-' + number.replaceAll('/', '-') + '.pdf'}
          url={pdf}
          terms={receipt.warrantyVersion ? 'Warranty' : receipt.amcException ? 'AMC-adjusted receipt' : 'Receipt'}
        />
        <details className="report-editor">
          <summary>View receipt details</summary>
          {children}
        </details>
      </div>
      <div className="delivery-actions">
        {error && <span role="alert">{error}</span>}
        <button onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}>
          <Download size={18} />
          Export PDF
        </button>
        {!emailedAt && customer.email && (
          <button disabled={busy} onClick={retry}>
            <Send size={17} />
            Send email
          </button>
        )}
        <button className="primary" disabled={busy} onClick={onClose}>
          <Check size={18} />
          Done
        </button>
      </div>
    </CustomerDialog>
  )
}
