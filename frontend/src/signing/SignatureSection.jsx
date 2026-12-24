import { useLayoutEffect, useRef, useState } from 'react'
import { signServiceReport } from '../useRecords.js'
import DeviceReview from './DeviceReview.jsx'
import { consent } from './consent.js'
import { reportView } from './reportView.js'
import { receive, staff } from './transfer.js'
import SignaturePad from './SignaturePad.jsx'
import SignaturePreview from './SignaturePreview.jsx'
import './SignatureSection.css'

export default function SignatureSection({
  ticket,
  report,
  amounts,
  dirty,
  busy,
  onPreview,
  onSign,
  stamp,
  engineerStrokes,
  onStamp,
  version,
  savedCorrection,
}) {
  const transfer = useRef(null)
  const [local, setLocal] = useState(null)
  const [link, setLink] = useState(null)
  const [status, setStatus] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const ink = report.signed

  function disconnect(revoke = false) {
    const live = transfer.current
    transfer.current = null
    if (!live) return
    if (revoke && live.id) staff('revoke', { id: live.id }, { keepalive: true }).catch(() => {})
    live.controller.abort()
  }

  // Leaving the report only detaches the staff window. An edit still
  // invalidates the outstanding request, as does explicit revocation.
  useLayoutEffect(() => () => disconnect(), [])

  useLayoutEffect(() => {
    function reset(revoke) {
      disconnect(revoke)
      setLink(null)
      setLocal(null)
      setStatus(savedCorrection ? 'Correction Requested' : '')
      setNotice(savedCorrection || '')
      setError('')
      setSending(false)
    }
    const leave = () => reset(false)
    reset(true)
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [report, savedCorrection])

  function correction(input) {
    setSending(false)
    setLink(null)
    setLocal(null)
    setError('')
    setStatus('Correction Requested')
    setNotice(input.reason)
  }

  async function signOnDevice(action, input) {
    if (action === 'correct') return correction(input)
    await onSign(() => signServiceReport(ticket.id, report, input, local.snapshot, version.current))
  }

  async function requestSignatureByEmail() {
    disconnect(true)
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
        } else if (event.type === 'correction') {
          transfer.current = null
          correction(event.input)
          return true
        } else if (event.type === 'sign' || event.type === 'correct') {
          const body = { id: live.id, nonce: event.nonce }
          const acknowledge = () => staff('ack', body, { signal: live.controller.signal })
          if (event.type === 'sign') {
            body.version = version.current
            await onSign(async () => {
              // Retry the same receipt if the server committed but the response was lost.
              await acknowledge().catch(error => {
                if (error instanceof TypeError && transfer.current === live) return acknowledge()
                throw error
              })
              transfer.current = null
            })
          } else {
            await acknowledge()
            if (transfer.current === live) {
              transfer.current = null
              correction(event.input)
            }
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
      setSending(false)
      setStatus('')
      setLink(null)
      setError(err.message)
    }
  }

  async function email(request) {
    setNotice('')
    setSending(true)
    setError('')
    try {
      await staff('email', { id: request.id, token: request.token }, { keepalive: true })
      if (transfer.current?.id === request.id)
        setNotice('Accepted by the mail server. Delivery is not confirmed.')
    } catch (err) {
      if (transfer.current?.id === request.id) setError(err.message)
    } finally {
      if (transfer.current?.id === request.id) setSending(false)
    }
  }

  function cancel() {
    disconnect(true)
    setSending(false)
    setLink(null)
    setStatus('Revoked')
    setNotice('')
    setError('')
  }

  const connecting = status === 'Connecting…'

  return (
    <details className="signature-section">
      <summary>Customer E-Signature {ink ? <span>Signed</span> : status && <span>{status}</span>}</summary>
      <p>
        {ink
          ? 'The signature is saved with this report. Signed reports cannot be edited.'
          : 'Signing automatically saves the report and locks it against edits.'}
      </p>
      {ink && (
        <div className="report-signatures">
          <div>
            <strong>Customer signature</strong>
            <SignaturePreview strokes={ink.strokes} label="Customer signature">
              <strong>{ink.name}</strong>
              <p>{ink.signedAt}</p>
              {ink.remarks && <p>{ink.remarks}</p>}
            </SignaturePreview>
          </div>
          <div className="engineer-signature">
            <SignaturePad
              label="Service Engineer Signature & Seal"
              strokes={engineerStrokes}
              preventFling
              disabled={busy}
              stamp={stamp}
            />
            <button type="button" className="secondary" disabled={busy} onClick={onStamp}>
              {stamp ? 'Remove Stamp' : 'Apply Stamp'}
            </button>
            <p>Temporary signature for preview, PDF and print only.</p>
          </div>
        </div>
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
              setLocal({ snapshot: reportView(ticket, report, amounts), consent })
            }}
          >
            Sign on Device
          </button>
        )}
        {(link || connecting) && (
          <button type="button" disabled={busy} onClick={cancel}>
            {link ? 'Revoke Signing Link' : 'Cancel'}
          </button>
        )}
      </div>
      {dirty && !ink && <p>Save Report before sending an email.</p>}
      {local && (
        <DeviceReview
          review={local}
          onSubmit={signOnDevice}
          close={() => busy ? false : setLocal(null)}
        />
      )}
      {link && (
        <p>
          {!sending && !error && 'You can close this report and the customer can sign later. '}
          Link expires{' '}
          {link.expiresAt.slice(0, 16)} UTC at the latest.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
