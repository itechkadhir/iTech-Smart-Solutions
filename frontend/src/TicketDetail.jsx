import { useEffect, useState } from 'react'
import { request } from './useRecords.js'

// Only the open history entry or edit dialog needs contact, feedback and product fields.
export default function TicketDetail({ ticket, children, onCancel, history = false }) {
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const complete = !ticket
  const id = ticket?.id
  useEffect(() => {
    if (complete || error) return
    const controller = new AbortController()
    const { signal } = controller
    const view = history ? '?view=history' : ''
    request('/tickets/' + encodeURIComponent(id) + view, { signal })
      .then((row) => {
        if (!signal.aborted) setDetail(row)
      })
      .catch((err) => {
        if (!signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [id, complete, error, history])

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
  const { creationSignature, ...fields } = detail
  // The list can predate this fetch. Only keep locally updated history status.
  const current = { ...fields, date: new Date(fields.date) }
  if (history && ticket.editVersion) {
    current.status = ticket.status
    current.editVersion = ticket.editVersion
  }
  return children(current, creationSignature)
}
