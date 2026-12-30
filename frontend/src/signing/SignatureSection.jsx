import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import DeviceReview from './DeviceReview.jsx'
import { consent } from './consent.js'
import { reportView } from './reportView.js'
import { loadServiceReport } from '../useRecords.js'
import { staff } from './transfer.js'
import SignaturePreview from './SignaturePreview.jsx'
import './SignatureSection.css'

export default function SignatureSection({
  ticket,
  report,
  amounts,
  dirty,
  busy,
  ink,
  onPreview,
  onSign,
  version,
  onRemoteSignature,
}) {
  const [local, setLocal] = useState(false)
  const [request, setRequest] = useState({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const link = request.requestId ? request : null
  const status = request.status
  const notice = request.notified
    ? 'Accepted by the mail server. Select Sign on Device to collect the customer’s signature.'
    : request.reason

  useLayoutEffect(() => {
    generation.current++
    setRequest({})
    setLocal(false)
    setSending(false)
    setError('')
  }, [report, ink])

  const acceptSignature = useEffectEvent((state) => {
    if (dirty || busy || local) return false
    if (!state.signatures?.customer ||
        JSON.stringify(reportView(ticket, report, amounts)) !== JSON.stringify(state.snapshot)) {
      setError('The report has changed. Reopen it to see the current signature.')
      return true
    }
    onRemoteSignature(state)
    return true
  })

  // Poll only while an emailed request is outstanding. Closing the editor stops
  // the status check, never the customer invitation.
  useEffect(() => {
    if (dirty || ink || sending || !version) return
    const controller = new AbortController()
    const { signal } = controller
    const current = generation.current
    let timer
    let checking = false
    const active = () => !signal.aborted && current === generation.current
    async function refresh() {
      if (!active() || checking || document.hidden) return
      clearTimeout(timer)
      checking = true
      try {
        const response = await staff('report-link', { action: 'status', ticketId: ticket.id }, { signal })
        const next = await response.json()
        if (!active()) return
        if (next.status === 'Signed') {
          const state = await loadServiceReport(ticket.id, signal)
          if (!active() || acceptSignature(state)) return
        } else {
          setRequest(previous => !next.status && !previous.requestId ? previous : next)
          if (!next.requestId) return
        }
        timer = setTimeout(refresh, 4000)
      } catch {
        if (active()) timer = setTimeout(refresh, 15000)
      } finally {
        checking = false
      }
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [ticket.id, report, version, dirty, ink, sending])

  async function signOnDevice(action, input) {
    if (action === 'sign') await onSign('customer', input)
    setLocal(false)
    setError('')
    if (action === 'correct') setRequest({ status: 'Correction Requested', reason: input.reason })
  }

  async function changeLink(action) {
    const current = ++generation.current
    setSending(true)
    setError('')
    try {
      const fields = action === 'send'
        ? { version, snapshot: reportView(ticket, report, amounts) }
        : { requestId: link.requestId }
      const response = await staff('report-link', { ticketId: ticket.id, action, ...fields })
      const next = await response.json()
      if (generation.current === current) setRequest(next)
    } catch (err) {
      if (generation.current === current) setError(err.message)
    } finally {
      if (generation.current === current) setSending(false)
    }
  }

  async function clearSignature() {
    setError('')
    try {
      await onSign('customer', null)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <details className="signature-section">
      <summary>Customer E-Signature {(ink || status) && <span role="status">{ink ? 'Signed' : status}</span>}</summary>
      <p>
        Confirming saves the report and signature. Edited reports need a new signature.
      </p>
      {ink && (
        <SignaturePreview strokes={ink.strokes} label="Customer signature">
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
        {ink && (
          <button type="button" className="secondary" disabled={busy || Boolean(link)} onClick={clearSignature}>
            Clear signature
          </button>
        )}
        {!ink && status !== 'Correction Requested' && (
          <button
            type="button"
            className="secondary"
            disabled={dirty || busy || sending || !ticket.email}
            onClick={() => changeLink('send')}
          >
            {sending ? 'Sending…' : link ? 'Resend Email' : 'Send Email'}
          </button>
        )}
        {!ink && status !== 'Correction Requested' && !link && !sending && (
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
        {link && (
          <button type="button" disabled={sending || busy} onClick={() => changeLink('revoke')}>
            Revoke Signing Link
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
          Link expires {link.expiresAt.slice(0, 16)} UTC. Resending replaces this link.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
