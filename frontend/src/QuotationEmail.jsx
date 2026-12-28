import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Info,
  Link2,
  Mail,
  Maximize2,
  Paperclip,
  Send,
  X,
} from 'lucide-react'
import { request } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import './QuotationEmail.css'

function messageFor(quote, totals) {
  const product = quote.items.length === 1 ? ' for ' + quote.items[0].name : ''
  const validity = quote.valid
    ? ' This quotation is valid until ' +
      new Date(quote.valid + 'T12:00').toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }) +
      '.'
    : ''
  return [
    'Dear ' + (quote.contact || quote.name) + ',',
    'Please find attached our signed quotation' +
      product +
      '. The total is ' +
      totals.total +
      ' including GST.' +
      validity,
    'Please reply if you have any questions.',
    'Regards,\niTech Smart Solutions India (P) Ltd.',
  ].join('\n\n')
}

function PdfPages({ blob }) {
  const canvas = useRef(null)
  const [doc, setDoc] = useState(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState(false)
  useEffect(() => {
    let task,
      cancelled = false
    async function load() {
      const [pdf, worker, data] = await Promise.all([
        import('pdfjs-dist/build/pdf.mjs'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        blob.arrayBuffer(),
      ])
      if (cancelled) return
      pdf.GlobalWorkerOptions.workerSrc = worker.default
      task = pdf.getDocument({ data })
      const document = await task.promise
      if (!cancelled) setDoc(document)
    }
    load().catch(() => {
      if (!cancelled) setError(true)
    })
    return () => {
      cancelled = true
      task?.destroy()
    }
  }, [blob])
  useEffect(() => {
    if (!doc) return
    let cancelled = false,
      render
    async function draw() {
      const sheet = await doc.getPage(page)
      if (cancelled) return
      const viewport = sheet.getViewport({ scale: 1.8 })
      const el = canvas.current
      el.width = Math.ceil(viewport.width)
      el.height = Math.ceil(viewport.height)
      render = sheet.render({ canvas: el, viewport })
      await render.promise
      if (!cancelled) el.setAttribute('aria-busy', 'false')
    }
    draw().catch(() => {
      if (!cancelled) setError(true)
    })
    return () => {
      cancelled = true
      render?.cancel()
    }
  }, [doc, page])
  if (error) return <p role="alert">Use Preview PDF to open the attachment in a new tab.</p>
  if (!doc) return <p role="status">Opening PDF…</p>
  return (
    <div className="email-pages">
      <canvas key={page} ref={canvas} aria-label={'Quotation page ' + page} aria-busy="true" />
      <div>
        <button
          type="button"
          aria-label="Previous PDF page"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span aria-live="polite">
          Page {page} of {doc.numPages}
        </span>
        <button
          type="button"
          aria-label="Next PDF page"
          disabled={page === doc.numPages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  )
}

export default function QuotationEmail({ selection, onClose }) {
  const { quote, totals, revision } = selection
  const signed = Boolean(quote.signature?.strokes?.length && quote.signer && revision)
  const path = '/quotations/' + encodeURIComponent(quote.id) + '/email'
  const modal = useRef(null)
  const sending = useRef(false)
  const [to, setTo] = useState(quote.email || '')
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [dirty, setDirty] = useState(false)
  const { close } = useDiscardGuard(onClose, !result && dirty)
  const last = result?.emailedAt || file?.last
  const ticket =
    quote.ticketId ?? (/^(iTSS\d{4}-\d{4}\/|JOB-)/i.test(quote.reference) && quote.reference)
  useLayoutEffect(() => {
    const dialog = modal.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    if (!signed) return
    const controller = new AbortController()
    let url
    async function preview() {
      // Skip a mount cancelled by React's development checks.
      await Promise.resolve()
      if (controller.signal.aborted) return
      const response = await fetch('/api' + path + '/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision }),
        signal: controller.signal,
      })
      if (!response.ok || !response.headers.get('X-Preview-Id')) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.error || 'Unable to prepare the signed PDF. Reopen the quotation.')
      }
      const blob = await response.blob()
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setFile({
        blob,
        url,
        token: response.headers.get('X-Preview-Id'),
        filename: response.headers.get('X-Attachment-Name'),
        last: response.headers.get('X-Last-Sent'),
      })
    }
    preview().catch((reason) => {
      if (!controller.signal.aborted) setError(reason.message)
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [signed, path, revision])

  async function send(event) {
    event.preventDefault()
    if (!file || sending.current || result || !event.nativeEvent.submitter) return
    const values = Object.fromEntries(new FormData(event.currentTarget))
    if (last && !window.confirm('This quotation was already sent. Send it again to ' + to + '?'))
      return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      setResult(
        await request(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...values, revision, token: file.token }),
        }),
      )
    } catch (reason) {
      setError(reason.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const openPdf = () => window.open(file.url, '_blank', 'noopener')
  const locked = busy || !!result
  return createPortal(
    <div className="tickets" onCancel={(e) => e.stopPropagation()}>
      <dialog
        ref={modal}
        className="new-ticket ticket-create quotation-email"
        aria-labelledby="quote-email-title"
        onCancel={(e) => {
          e.preventDefault()
          if (!busy) close()
        }}
      >
        <div className="ticket-heading">
          <span className="ticket-symbol">
            <Mail size={22} />
          </span>
          <h2 id="quote-email-title">Email Quotation</h2>
          <button type="button" aria-label="Close email" disabled={busy} onClick={close}>
            <X size={20} />
          </button>
        </div>
        <form
          onSubmit={send}
          onChange={() => setDirty(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault()
          }}
        >
          <div className="ticket-fields">
            <div className="email-banner">
              <span aria-hidden="true">
                {quote.name
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((word) => word[0])
                  .join('')
                  .toUpperCase()}
              </span>
              <strong>{quote.name}</strong>
              <span>{quote.number}</span>
              {ticket && (
                <strong>
                  <Link2 size={17} />
                  {ticket}
                </strong>
              )}
              {signed && (
                <b>
                  <Check size={15} />
                  Signed
                </b>
              )}
            </div>
            {!signed ? (
              <section className="ticket-section">
                <p className="full">
                  This quotation needs an authorized signature. Open Edit in Quotation History,
                  choose Sign on Device under Authorization, and save the quotation before sending.
                </p>
              </section>
            ) : (
              <div className="email-columns">
                <div className="email-compose">
                  <section className="ticket-section">
                    <h3>
                      <Mail />
                      Email details
                    </h3>
                    <label>
                      To
                      <input
                        type="email"
                        name="to"
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        required
                        maxLength={254}
                        readOnly={locked}
                      />
                    </label>
                    <label>
                      Cc (optional)
                      <input
                        type="email"
                        name="cc"
                        placeholder="Add email address"
                        maxLength={254}
                        readOnly={locked}
                      />
                    </label>
                    <label>
                      Subject
                      <input
                        name="subject"
                        defaultValue={'Quotation ' + quote.number + ' for ' + quote.name}
                        maxLength={255}
                        required
                        readOnly={locked}
                      />
                    </label>
                    <label>
                      Message
                      <textarea
                        name="message"
                        defaultValue={messageFor(quote, totals)}
                        required
                        maxLength={10000}
                        readOnly={locked}
                      />
                    </label>
                  </section>
                  <section className="ticket-section">
                    <h3>
                      <Paperclip />
                      Attachment
                    </h3>
                    {file && (
                      <div className="email-file">
                        <strong>
                          <FileText size={19} />
                          {file.filename}
                        </strong>
                        <button type="button" onClick={openPdf}>
                          <Eye size={16} />
                          Preview PDF
                        </button>
                        <div>
                          <span>
                            <Check size={15} />
                            Authorized signature{quote.signature.sealed ? ' & seal' : ''}
                          </span>
                          <span>
                            <Check size={15} />
                            Terms &amp; conditions included
                          </span>
                        </div>
                      </div>
                    )}
                    {last && (
                      <p>
                        Last accepted by mail server ·{' '}
                        {new Date(last).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                      </p>
                    )}
                  </section>
                </div>
                <section className="ticket-section email-preview">
                  <h3>
                    <FileText />
                    Signed PDF preview
                    <button
                      type="button"
                      aria-label="Expand PDF"
                      disabled={!file}
                      onClick={openPdf}
                    >
                      <Maximize2 />
                    </button>
                  </h3>
                  {file ? (
                    <PdfPages blob={file.blob} />
                  ) : (
                    !error && <p role="status">Preparing signed PDF…</p>
                  )}
                </section>
              </div>
            )}
          </div>
          <div className="ticket-footer">
            {error ? (
              <p role="alert">{error}</p>
            ) : (
              signed && (
                <p role="status">
                  <Info size={17} />
                  {result
                    ? 'Mail server accepted the email for ' +
                      to +
                      '.' +
                      (result.ccRejected ? ' The CC address was rejected.' : '')
                    : busy
                      ? 'Sending signed PDF…'
                      : to
                        ? 'The signed PDF will be sent to ' + to + '.'
                        : 'Enter the recipient email address.'}
                </p>
              )
            )}
            <button type="button" disabled={busy} onClick={close}>
              {result || !signed ? 'Close' : 'Cancel'}
            </button>
            {signed && !result && (
              <button type="submit" className="primary" disabled={!file || busy}>
                <Send size={17} />
                {busy ? 'Sending…' : 'Send Email'}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </div>,
    document.body,
  )
}
