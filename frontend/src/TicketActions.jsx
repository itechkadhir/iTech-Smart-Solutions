import { useEffect, useRef } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import './TicketActions.css'

export function TicketActions({ ticket, onAction }) {
  return (
    <div className="ticket-actions">
      <button
        type="button"
        aria-label={`Edit ticket ${ticket.id}`}
        aria-haspopup="dialog"
        onClick={() => onAction({ mode: 'edit', ticket })}
      >
        <Pencil size={15} /> Edit
      </button>
      <button
        type="button"
        className="delete-action"
        aria-label={`Delete ticket ${ticket.id}`}
        aria-haspopup="dialog"
        onClick={() => onAction({ mode: 'delete', ticket })}
      >
        <Trash2 size={15} /> Delete
      </button>
    </div>
  )
}

export function DeleteTicket({ ticket, onCancel, onConfirm }) {
  const dialog = useRef(null)

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog
      className="delete-ticket"
      ref={dialog}
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      onCancel={onCancel}
    >
      <h2 id="delete-title">Delete ticket?</h2>
      <p id="delete-description">
        This removes ticket <strong>{ticket.id}</strong>
        {ticket.name.trim() && <> for <strong>{ticket.name}</strong></>}
        {' '}and its feedback permanently.
      </p>
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="confirm-delete" onClick={onConfirm}>
          <Trash2 size={16} /> Delete ticket
        </button>
      </div>
    </dialog>
  )
}
