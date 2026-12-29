import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { staff } from './transfer.js'
import SignaturePreview from './SignaturePreview.jsx'
import { currentTicketApproval } from './ticketApproval.js'

export default function TicketApproval({ ticket, review, refresh, markSent, timestamp, children }) {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(null)
  const panel = useRef(null)
  const { ticketApproval: approval, originalAcknowledgement: original, stale } = review
  const approved = currentTicketApproval(review)
  const pending = !approved && approval?.pending
  const { id, editVersion, email } = ticket

  // Recheck when returning to an open ticket. Only outstanding invitations poll.
  useEffect(() => {
    if (stale || sending) return
    const controller = new AbortController()
    const { signal } = controller
    let checking = false
    async function check() {
      if (checking || document.hidden || !panel.current?.getClientRects().length) return
      checking = true
      try {
        await refresh(signal)
        if (!signal.aborted) setError('')
      } catch {
        if (!signal.aborted) setError(pending
          ? 'Could not refresh approval. Retrying…'
          : 'Could not refresh approval. Reopen the ticket.')
      } finally {
        checking = false
      }
    }
    const timer = pending && setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [pending, refresh, stale, sending])

  async function send() {
    if (
      sending ||
      !window.confirm(
        'Send ticket ' +
          id +
          ' to ' +
          email +
          ' for approval?' +
          (pending ? ' The previous link will stop working.' : ''),
      )
    )
      return
    setSending(true)
    setError('')
    try {
      await staff('ticket-approval', { ticketId: id, version: editVersion })
      markSent()
    } catch (err) {
      setError(err.message)
      // The customer may already have signed or another user may have edited the ticket.
      await refresh().catch(() => null)
    } finally {
      setSending(false)
    }
  }

  function toggleSignature(which, label = 'signature') {
    const visible = show === which
    return (
      <button type="button" aria-expanded={visible} onClick={() => setShow(visible ? null : which)}>
        {visible ? 'Hide' : 'View'} {label}
      </button>
    )
  }

  return (
    <>
      <div className={children ? 'oc-row oc-charges' : 'oc-row'} ref={panel}>
        {children}
        <div className="oc-approval">
          <span>Customer acknowledgement</span>
          <strong className="oc-signed" aria-live="polite">
            {stale ? 'Ticket changed. Reopen it to see the latest approval.' : approved ? (
              <>
                <CheckCircle2 />
                Approved · {timestamp(approved.signedAt)}
                {toggleSignature('current')}
              </>
            ) : (
              <>
                Not approved
                {email && (
                  <button type="button" disabled={sending} onClick={send}>
                    {sending ? 'Sending…' : pending ? 'Resend approval email' : 'Send approval email'}
                  </button>
                )}
              </>
            )}
          </strong>
          {!stale && !approved && !email && <span>Add an email address in Edit Ticket to request approval.</span>}
          {pending && <span role="status">Email sent. Awaiting customer approval.</span>}
          {approval?.correction && <span>Correction requested · {approval.correction}</span>}
          {original?.strokes?.length > 0 && (
            <div className="oc-signed">
              Original ticket acknowledgement · View only
              {toggleSignature('original', approved ? 'original signature' : 'signature')}
            </div>
          )}
          {error && !stale && <span role="alert">{error}</span>}
        </div>
      </div>
      {approved && show === 'current' && (
        <SignaturePreview strokes={approved.strokes} label={approved.signer ? 'Customer email signature' : 'Ticket creation signature'}>
          <strong>Customer e-signature</strong>
          <p>{approved.signer ? approved.signer + ' · Email approval' : 'At ticket creation'} · View only</p>
        </SignaturePreview>
      )}
      {original && show === 'original' && (
        <SignaturePreview strokes={original.strokes} label="Ticket creation signature">
          <strong>Customer e-signature</strong>
          <p>Original ticket acknowledgement · {timestamp(original.signedAt)} · View only</p>
        </SignaturePreview>
      )}
    </>
  )
}
