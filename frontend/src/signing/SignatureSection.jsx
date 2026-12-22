import { useLayoutEffect, useRef, useState } from 'react'
import DeviceReview from './DeviceReview.jsx'
import { consent } from './consent.js'
import { reportView } from './reportView.js'
import { receive, staff } from './transfer.js'
import SignaturePreview from './SignaturePreview.jsx'
import './SignatureSection.css'

export default function SignatureSection({
  ticket,
  report,
  amounts,
  dirty,
  busy,
  signature,
  onPreview,
  onRate,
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

  async function signOnDevice(action, input) {
    if (input.rating) await onRate(input.rating)
    finish(action, input)
    if (input.rating && dirty) {
      setNotice('Save Report or Save PDF to keep the rating. Only PDF and Print include the signature.')
    }
  }

  async function requestSignatureByEmail() {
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
          setLink({ id: event.id, token: event.token, expiresAt: event.expiresAt })
          setStatus('Awaiting Signature')
          void email(event)
        } else if (event.type === 'viewed') {
          setStatus('Viewed')
        } else if (event.type === 'sign' || event.type === 'correct') {
          if (event.input.rating) await onRate(event.input.rating)
          if (transfer.current !== live) return true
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

  async function email(request) {
    setSending(true)
    setError('')
    try {
      await staff('email', { id: request.id, token: request.token })
      if (transfer.current?.id === request.id)
        setNotice('Accepted by the mail server. Delivery is not confirmed.')
    } catch (err) {
      if (transfer.current?.id === request.id) setError(err.message)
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
      {ink && (
        <SignaturePreview strokes={ink.strokes}>
          <strong>{ink.name}</strong>
          <p>{ink.signedAt}</p>
          {ink.remarks && <p>{ink.remarks}</p>}
        </SignaturePreview>
      )}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy || !amounts}
          onClick={onPreview}
        >
          Preview Service Report
        </button>
        {!ink && status !== 'Correction Requested' && (
          <button
            type="button"
            className="secondary"
            disabled={dirty || busy || connecting || sending || !ticket.email}
            onClick={() => (link ? email(link) : requestSignatureByEmail())}
          >
            {sending ? 'Sending…' : link ? 'Resend Email' : 'Send Email'}
          </button>
        )}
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
        {(link || connecting) && (
          <button type="button" onClick={cancel}>
            {link ? 'Revoke Signing Link' : 'Cancel'}
          </button>
        )}
      </div>
      {dirty && !ink && <p>Save Report before sending an email.</p>}
      {local && (
        <DeviceReview
          review={{ snapshot: reportView(ticket, report, amounts), consent }}
          onSubmit={signOnDevice}
          close={() => setLocal(false)}
        />
      )}
      {link && (
        <p>
          Keep this report open until the signature arrives. Link expires{' '}
          {link.expiresAt.slice(0, 16)} UTC at the latest.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
