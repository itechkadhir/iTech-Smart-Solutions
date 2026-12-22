import { useEffect, useRef } from 'react'
import { Eye, Pencil, Trash2 } from 'lucide-react'
import { RowMenu } from './RecordActions.jsx'
import './TicketActions.css'

const actions = [
  { key: 'view', label: 'View Tickets', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

export function TicketActions({ ticket, onViewTickets, onAction }) {
  function choose(mode) {
    if (mode === 'view') onViewTickets(ticket)
    else onAction({ mode, ticket })
  }

  return (
    <RowMenu
      name={`ticket ${ticket.id}`}
      menuLabel="Ticket actions"
      actions={actions}
      onChoose={choose}
    />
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
