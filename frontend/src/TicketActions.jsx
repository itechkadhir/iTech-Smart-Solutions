import { Eye, Pencil, Trash2 } from 'lucide-react'
import { RowMenu } from './RecordActions.jsx'
import DeleteReview from './DeleteReview.jsx'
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
  return (
    <DeleteReview
      kind="ticket"
      path={'/tickets/' + encodeURIComponent(ticket.id)}
      onClose={onCancel}
      onConfirm={onConfirm}
    >
      {archive => (
        <>
          {archive ? 'Archive' : 'Permanently delete'} ticket <strong>{ticket.id}</strong>
          {ticket.name.trim() && <> for <strong>{ticket.name}</strong></>}
          {archive ? '? Its linked documents and signatures will be kept.' : ' and its feedback?'}
        </>
      )}
    </DeleteReview>
  )
}
