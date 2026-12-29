import { useEffect, useState } from 'react'
import { request } from './useRecords.js'

// Only the open history entry or edit dialog needs contact, feedback and product fields.
export default function TicketDetail({ ticket, children, onCancel, history = false, onResolved }) {
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const complete =
    !ticket || (!history && Object.hasOwn(ticket, 'address') && Object.hasOwn(ticket, 'feedback'))
  const id = ticket?.id
  useEffect(() => {
    if (complete || error) return
    const controller = new AbortController()
    const { signal } = controller
    const view = history ? '?view=history' : ''
    request('/tickets/' + encodeURIComponent(id) + view, { signal })
      .then((row) => {
        if (signal.aborted) return
        setDetail(row)
        onResolved?.(row)
      })
      .catch((err) => {
        if (!signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [id, complete, error, history, onResolved])

  if (complete) return children(ticket)
  if (error)
    return (
      <div className="line panel" role="alert">
        {error}
        <button onClick={() => setError('')}>Retry</button>
        {onCancel && <button onClick={onCancel}>Cancel</button>}
      </div>
    )
  if (detail?.id !== id) return <p role="status">Loading...</p>
  // Keep current and archived customer ink out of downstream document and edit forms.
  const { creationSignature, creationSignedAt, originalAcknowledgement, ticketApproval, ...fields } = detail
  // A summary can be older than the detail. Never pair stale form values with a fresh version.
  const current = history && ticket.editVersion ? { ...fields, ...ticket } : { ...ticket, ...fields }
  current.date = new Date(fields.date)
  return children(current, { creationSignature, creationSignedAt, originalAcknowledgement, ticketApproval })
}
