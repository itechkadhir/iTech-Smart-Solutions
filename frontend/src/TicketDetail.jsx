import { useEffect, useState } from 'react'
import { request } from './useRecords.js'

// Only the open history entry or edit dialog needs contact, feedback and product fields.
export default function TicketDetail({ ticket, children, onCancel }) {
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const complete =
    !ticket || (Object.hasOwn(ticket, 'address') && Object.hasOwn(ticket, 'feedback'))
  const id = ticket?.id
  useEffect(() => {
    if (complete || error) return
    const controller = new AbortController()
    const { signal } = controller
    request('/tickets/' + encodeURIComponent(id), { signal })
      .then((row) => {
        if (!signal.aborted) setDetail(row)
      })
      .catch((err) => {
        if (!signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [id, complete, error])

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
  return children({ ...detail, ...ticket })
}
