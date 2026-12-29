import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { request } from '../useRecords.js'
import { staff } from './transfer.js'
import SignaturePreview from './SignaturePreview.jsx'

export default function TicketApproval({ ticket, signature, signedAt, timestamp, children }) {
  const [approval, setApproval] = useState(ticket.ticketApproval)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  const panel = useRef(null)
  const strokes = signature || approval?.strokes
  const date = signedAt || approval?.signedAt
  const approved = Boolean(strokes?.length && date)
  const pending = approval?.pending
  const { id, editVersion, email } = ticket

  // Check only an outstanding invitation while its ticket is actually open.
  useEffect(() => {
    if (!pending) return
    const controller = new AbortController()
    const { signal } = controller
    let checking = false
    async function refresh() {
      if (checking || document.hidden || !panel.current?.getClientRects().length) return
      checking = true
      try {
        const current = await request('/tickets/' + encodeURIComponent(id) + '?view=history', { signal })
        if (signal.aborted) return
        if (current.editVersion !== editVersion) {
          setError('Ticket changed. Reopen it to see the latest approval.')
          clearInterval(timer)
          return
        }
        setApproval(current.ticketApproval)
        setError('')
      } catch {
        if (!signal.aborted) setError('Could not refresh approval. Retrying…')
      } finally {
        checking = false
      }
    }
    const timer = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [pending, id, editVersion])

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
      setApproval({ pending: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <div className={children ? 'oc-row oc-charges' : 'oc-row'} ref={panel}>
        {children}
        <div className="oc-approval">
          <span>Customer acknowledgement</span>
          <strong className="oc-signed" aria-live="polite">
            {approved ? (
              <>
                <CheckCircle2 />
                Approved · {timestamp(date)}
                <button type="button" aria-expanded={show} onClick={() => setShow(!show)}>
                  {show ? 'Hide' : 'View'} signature
                </button>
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
          {!approved && !email && <span>Add an email address in Edit Ticket to request approval.</span>}
          {pending && <span role="status">Email sent. Awaiting customer approval.</span>}
          {approval?.correction && <span>Correction requested · {approval.correction}</span>}
          {error && <span role="alert">{error}</span>}
        </div>
      </div>
      {approved && show && (
        <SignaturePreview strokes={strokes} label={signature ? 'Ticket creation signature' : 'Customer email signature'}>
          <strong>Customer e-signature</strong>
          <p>{signature ? 'At ticket creation' : approval.signer + ' · Email approval'} · View only</p>
        </SignaturePreview>
      )}
    </>
  )
}
