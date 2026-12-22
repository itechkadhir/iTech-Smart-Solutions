import { useEffect, useRef, useState } from 'react'
import { Mail, PenLine } from 'lucide-react'
import { receiveStream, staff } from './transfer.js'
import DeviceReview from './DeviceReview.jsx'

function validRecipient(email) {
  return Boolean(email && /^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email))
}

function disconnect(session, cancel = false) {
  if (!session) return
  session.observer?.disconnect()
  if (!session.id || (session.emailedTicket && !cancel)) return session.controller.abort()
  // Revoke first so closing the stream does not race the cancellation request.
  staff('revoke', { id: session.id }, { keepalive: true })
    .catch(() => {})
    .finally(() => session.controller.abort())
}

export function useTicketAgreement(existing, onApproved) {
  const current = useRef(null)
  const [state, setState] = useState({})
  const [alternate, setAlternate] = useState(null)

  useEffect(() => {
    function end() {
      disconnect(current.current)
      current.current = null
    }
    function leave() {
      end()
      setAlternate(null)
      setState({})
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      end()
    }
  }, [])

  function reset(message = 'Details changed. You can request a new signature.') {
    if (!current.current) return
    disconnect(current.current, true)
    current.current = null
    setAlternate(null)
    setState({ message })
  }

  async function sendEmail(session) {
    if (session !== current.current || session.sending) return
    session.sending = true
    setState({ waiting: true, sending: true, message: 'Sending agreement email…' })
    let error
    try {
      await staff(
        'agreement-email',
        { id: session.id, token: session.token },
        session.emailedTicket ? { keepalive: true } : { signal: session.controller.signal },
      )
    } catch (err) {
      error = err instanceof TypeError ? 'Unable to confirm sending. Check your connection.' : err.message
    } finally {
      session.sending = false
    }
    if (session !== current.current) return
    // A customer may have opened the link while SMTP was still responding.
    setState(previous => previous.sending ? {
      waiting: true,
      resend: () => sendEmail(session),
      canClose: !error,
      message: 'Email accepted by the mail server. Waiting for customer agreement.',
      error,
    } : previous)
  }

  async function request(form, draft, { email, device = false }) {
    if (form && !form.reportValidity()) return
    if (!device && !validRecipient(email)) {
      setState({ error: 'Enter a valid customer or alternate email address.' })
      return
    }
    reset()
    const session = { controller: new AbortController(), draft: JSON.stringify(draft) }
    current.current = session
    const { signal } = session.controller
    if (form) {
      // The department, priority and mobile date pickers update hidden fields.
      const hidden = new Map(
        Array.from(form.querySelectorAll('input[type="hidden"][name]'), input => [input.name, input.value]),
      )
      session.observer = new MutationObserver((changes) => {
        if (current.current !== session) return
        const changed = changes.some(({ target }) =>
          target.type === 'hidden' && target.name && target.value !== (hidden.get(target.name) ?? ''),
        )
        if (changed) reset()
      })
      session.observer.observe(form, { subtree: true, attributes: true, attributeFilter: ['value'] })
    }
    setState({ waiting: true, message: 'Preparing the agreement…' })

    try {
      const target = existing ? { existing } : { draft }
      const body = device ? { ...target, device: true } : { ...target, recipient: email }
      await receiveStream('agreement', body, signal, async (event) => {
        if (session !== current.current) return true
        if (event.type === 'ready') {
          session.id = event.id
          if (device) {
            if (!event.review?.summary) throw new Error('Ticket review is unavailable.')
            setState({
              waiting: true,
              message: 'Customer is reviewing the ticket.',
              device: {
                review: event.review,
                submit: (action, input) =>
                  staff('agreement-device', { id: session.id, action, input }, { signal }),
              },
            })
          } else if (event.preview) {
            setState({
              waiting: true,
              preview: event.origin + '/sign/#' + (existing ? 'approval.' : 'ticket.') + event.token,
              message: 'Local preview only. Check the HTTPS signing address for email links.',
            })
          } else {
            session.emailedTicket = Boolean(existing)
            session.token = event.token
            void sendEmail(session)
          }
        } else if (event.type === 'viewed') {
          setState({ waiting: true, canClose: session.emailedTicket, message: 'Customer is reviewing the ticket.' })
        } else if (existing && event.type === 'saved') {
          current.current = null
          onApproved()
          return true
        } else if (existing && event.type === 'correction') {
          session.id = null
          reset('Correction requested. ' + event.input.reason)
          return true
        } else if (event.type === 'agreement' || event.type === 'correct') {
          await staff('ack', { id: session.id, nonce: event.nonce }, { signal })
          if (existing && event.type === 'agreement' && session === current.current) {
            current.current = null
            onApproved()
            return true
          }
          if (event.type === 'correct' && session === current.current) {
            session.id = null
            reset('Correction requested. ' + event.input.reason)
            return true
          }
        } else if (event.type === 'approved') {
          setState({
            proof: event.proof,
            message: 'Customer agreed to this ticket.',
          })
        } else {
          session.id = null
          reset(event.type === 'used' ? '' : 'Agreement ended. You can request a new signature.')
          return true
        }
      })
    } catch (error) {
      if (session !== current.current) return
      disconnect(session)
      current.current = null
      setAlternate(null)
      setState({
        error: error instanceof TypeError
          ? 'Could not connect to customer signing. Please try again.'
          : error.message,
      })
    }
  }

  function matches(draft) {
    return state.proof && current.current?.draft === JSON.stringify(draft)
  }

  return { ...state, alternate, setAlternate, request, reset, matches }
}

export function SavedTicketAgreement({ ticket, onApproved }) {
  const target = { id: ticket.id, version: ticket.editVersion, generation: ticket.generation }
  const agreement = useTicketAgreement(target, onApproved)
  return (
    <>
      <TicketAgreement agreement={agreement} email={ticket.email} correction={ticket.approvalCorrection} />
      {agreement.device && (
        <DeviceReview
          review={agreement.device.review}
          onSubmit={agreement.device.submit}
          close={() => agreement.reset('Agreement cancelled.')}
        />
      )}
    </>
  )
}

export default function TicketAgreement({ agreement, email, ticketData, correction }) {
  const existing = !ticketData
  const { alternate, setAlternate } = agreement
  const recipient = alternate ?? email

  function start(event, options) {
    const form = event.currentTarget.form
    agreement.request(form, ticketData?.(form), options)
  }

  return (
    <section
      className="ticket-section ticket-agreement"
      aria-label={existing ? 'Request customer approval' : undefined}
      aria-labelledby={existing ? undefined : 'agreement-title'}
    >
      {!existing && <h3 className="full" id="agreement-title"><Mail size={18} /> Customer agreement</h3>}
      <label>
        Agreement email
        <input
          inputMode="email"
          autoComplete="off"
          readOnly={existing && agreement.waiting}
          value={recipient}
          onChange={event => setAlternate(event.target.value)}
          onBlur={() => { if (!recipient.trim()) setAlternate(null) }}
        />
      </label>
      <div className="actions">
        {agreement.waiting ? (
          <>
            {agreement.preview && (
              <button type="button" className="secondary"
                onClick={() => window.open(agreement.preview, '_blank', 'noopener,noreferrer')}>
                Open local preview
              </button>
            )}
            {(agreement.sending || agreement.resend) && (
              <button type="button" className="secondary"
                disabled={agreement.sending} onClick={agreement.resend}>
                Resend email
              </button>
            )}
            <button type="button" onClick={() => agreement.reset('Agreement cancelled.')}>
              Cancel request
            </button>
          </>
        ) : !agreement.proof && (
          <>
            <button
              type="button"
              className="secondary"
              onClick={event => start(event, { email: recipient.trim() })}
            >
              <Mail size={16} /> Send email
            </button>
            <button
              type="button"
              className="secondary"
              aria-haspopup="dialog"
              onClick={event => start(event, { device: true })}
            >
              <PenLine size={16} /> Sign on Device
            </button>
          </>
        )}
      </div>
      {existing ? (
        (agreement.error || agreement.message || correction) && (
          <small className="report-wide" role={agreement.error ? 'alert' : 'status'}>
            {agreement.error || agreement.message || 'Correction requested. ' + correction}
            {agreement.waiting && !agreement.error && (agreement.canClose
              ? ' You can close View Tickets.'
              : ' Keep View Tickets open.')}
          </small>
        )
      ) : (
        <small className="full" role={agreement.error ? 'alert' : 'status'}>
          <strong>{agreement.proof ? 'Approved' : 'Not approved'}</strong> ·{' '}
          {agreement.error || agreement.message ||
            'E-signature is optional. Use the customer email or enter another address for this request only.'}
          {agreement.waiting && ' Keep this form open or cancel the request to create without a signature.'}
        </small>
      )}
    </section>
  )
}
