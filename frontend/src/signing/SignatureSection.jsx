import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PenLine } from 'lucide-react'
import CustomerDialog from '../CustomerDialog.jsx'
import { consent } from './consent.js'
import { reportView } from './reportView.js'
import { receive, staff } from './transfer.js'
import './SignatureSection.css'

const ShareActions = lazy(() => import('./ShareActions.jsx'))
const SigningPage = lazy(() => import('./SigningPage.jsx'))

function DeviceReview({ snapshot, onSubmit, close }) {
  return createPortal(
    <div className="tickets" onCancel={(event) => event.stopPropagation()}>
      <CustomerDialog
        className="device-review"
        title="Customer E-Signature"
        icon={PenLine}
        onClose={close}
      >
        <div tabIndex={-1} data-initial-focus>
          <Suspense fallback={<p>Opening report…</p>}>
            <SigningPage initialData={{ snapshot, consent }} submit={onSubmit} />
          </Suspense>
        </div>
      </CustomerDialog>
    </div>,
    document.body,
  )
}

function SignaturePreview({ ink }) {
  return (
    <div className="signature-preview">
      <svg viewBox="0 0 900 300" role="img" aria-label="Temporary signature">
        {ink.strokes.map((stroke, index) => (
          <polyline
            key={index}
            points={stroke.join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
          />
        ))}
      </svg>
      <div>
        <strong>{ink.name}</strong>
        <p>{ink.signedAt}</p>
        {ink.remarks && <p>{ink.remarks}</p>}
      </div>
    </div>
  )
}

export default function SignatureSection({
  ticket,
  report,
  amounts,
  dirty,
  busy,
  signature,
  onPreview,
}) {
  const transfer = useRef(null)
  const [local, setLocal] = useState(false)
  const [link, setLink] = useState(null)
  const [status, setStatus] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [ink, setInk] = useState(null)

  function disconnect() {
    const live = transfer.current
    transfer.current = null
    if (!live) return
    if (live.id) staff('revoke', { id: live.id }, { keepalive: true }).catch(() => {})
    live.controller.abort()
  }

  useLayoutEffect(() => {
    function reset() {
      disconnect()
      signature.current = null
      setInk(null)
      setLink(null)
      setLocal(false)
      setStatus('')
      setNotice('')
      setError('')
      setSending(false)
    }
    reset()
    window.addEventListener('pagehide', reset)
    return () => {
      window.removeEventListener('pagehide', reset)
      disconnect()
      signature.current = null
    }
  }, [report, signature])

  function finish(action, input) {
    setLink(null)
    setLocal(false)
    setError('')
    if (action === 'correct') {
      setStatus('Correction Requested')
      setNotice(input.reason)
      return
    }
    const signedAt = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
    signature.current = {
      name: input.name,
      strokes: input.strokes,
      remarks: input.remarks,
      signedAt,
    }
    setInk(signature.current)
    setStatus('Signed temporarily')
    setNotice('Use Save PDF or Print before closing this report.')
  }

  async function generate() {
    if (
      link &&
      !window.confirm('Replace the current signing link? It will stop working immediately.')
    )
      return
    disconnect()
    const live = { controller: new AbortController() }
    transfer.current = live
    setLink(null)
    setError('')
    setNotice('')
    setStatus('Connecting…')
    try {
      await receive(ticket.id, live.controller.signal, async (event) => {
        if (transfer.current !== live) return true
        if (event.type === 'ready') {
          live.id = event.id
          const snapshot = reportView(ticket, report, amounts)
          if (JSON.stringify(snapshot) !== JSON.stringify(event.snapshot)) {
            throw new Error(
              'The saved report has changed. Reopen it before sending a link.',
            )
          }
          setLink({ ...event, ticket: snapshot.ticket, date: report.date })
          setStatus('Awaiting Signature')
        } else if (event.type === 'viewed') {
          setStatus('Viewed')
        } else if (event.type === 'sign' || event.type === 'correct') {
          await staff(
            'ack',
            { id: live.id, nonce: event.nonce },
            { signal: live.controller.signal },
          )
          if (transfer.current === live) {
            transfer.current = null
            finish(event.type, event.input)
          }
          return true
        } else {
          throw new Error(
            'Signing link closed or expired. Reopen the saved report to request a new signature.',
          )
        }
      })
    } catch (err) {
      if (transfer.current !== live) return
      disconnect()
      setStatus('')
      setLink(null)
      setError(err.message)
    }
  }

  async function email() {
    setSending(true)
    setError('')
    try {
      await staff('email', { id: link.id, token: link.token })
      if (transfer.current?.id === link.id)
        setNotice('Accepted by the mail server. Delivery is not confirmed.')
    } catch (err) {
      if (transfer.current?.id === link.id) setError(err.message)
    } finally {
      setSending(false)
    }
  }

  function cancel() {
    disconnect()
    setLink(null)
    setStatus('Revoked')
    setNotice('')
    setError('')
  }

  const connecting = status === 'Connecting…'
  return (
    <details className="signature-section">
      <summary>Customer E-Signature {status && <span>{status}</span>}</summary>
      <p>
        Temporary only. Editing, closing or reloading this report clears the signature. Save
        Report never stores it.
      </p>
      {ink && <SignaturePreview ink={ink} />}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy || !amounts}
          onClick={onPreview}
        >
          Preview Service Report
        </button>
        {!ink && status !== 'Correction Requested' && !link && !connecting && (
          <button
            type="button"
            className="primary"
            disabled={busy || !amounts}
            onClick={() => {
              setError('')
              setLocal(true)
            }}
          >
            Sign on Device
          </button>
        )}
        {!ink && status !== 'Correction Requested' && !dirty && !connecting && (
          <button
            type="button"
            disabled={busy || sending}
            className="secondary"
            onClick={generate}
          >
            {link ? 'Resend Signing Link' : 'Generate Signing Link'}
          </button>
        )}
        {(link || connecting) && (
          <button type="button" onClick={cancel}>
            {link ? 'Revoke Signing Link' : 'Cancel'}
          </button>
        )}
      </div>
      {dirty && !ink && <p>Save Report before generating a remote link.</p>}
      {local && (
        <DeviceReview
          snapshot={reportView(ticket, report, amounts)}
          onSubmit={finish}
          close={() => setLocal(false)}
        />
      )}
      {link && (
        <Suspense fallback={<p>Loading sharing options…</p>}>
          <p>
            Keep this report open until the signature arrives. Link expires{' '}
            {link.expiresAt.slice(0, 16)} UTC at the latest.
          </p>
          <ShareActions
            key={link.id}
            link={link}
            smtp={link.smtp}
            send={email}
            busy={sending}
          />
        </Suspense>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
