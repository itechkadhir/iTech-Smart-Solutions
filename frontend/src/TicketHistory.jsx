import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Ticket,
  X,
} from 'lucide-react'
import { TicketActions } from './TicketActions.jsx'
import { customerKey } from './tickets.js'
import './TicketHistory.css'

const serviceFields = [
  ['department', 'Department'],
  ['product', 'Product'],
  ['brand', 'Brand'],
  ['model', 'Model number'],
]

const contactFields = [
  ['contact', 'Contact person'],
  ['mobile', 'Mobile number'],
  ['email', 'Email'],
  ['address', 'Address'],
]

function TicketFields({ ticket, fields }) {
  const available = fields.filter(([key]) => ticket[key])
  if (!available.length) return null

  return (
    <dl>
      {available.map(([field, label]) => (
        <div key={field}>
          <dt>{label}</dt>
          <dd>{ticket[field]}</dd>
        </div>
      ))}
    </dl>
  )
}


export function PriorityBadge({ ticket }) {
  if (ticket.status === 'Completed') return null

  const { priority } = ticket
  return (
    <span className="priority-badge" data-priority={priority}>
      {priority ? priority + ' priority' : 'Priority not set'}
    </span>
  )
}

function TicketStatus({ ticket, onUpdate }) {
  const [editing, setEditing] = useState(false)
  const completeButton = useRef(null)

  function finishEditing() {
    setEditing(false)
    completeButton.current.focus()
  }

  async function saveFeedback(event) {
    event.preventDefault()
    const form = event.currentTarget
    const feedback = form.elements.feedback.value.trim()
    if (!feedback) {
      form.elements.feedback.setCustomValidity('Enter customer feedback before saving.')
      form.reportValidity()
      return
    }

    if (await onUpdate(ticket.id, { status: 'Completed', feedback })) finishEditing()
  }

  return (
    <>
      <div className="status-options" role="group" aria-label={`Status for ${ticket.id}`}>
        <strong>Update status</strong>
        <button
          type="button"
          aria-pressed={ticket.status === 'Pending'}
          onClick={async () => {
            if (await onUpdate(ticket.id, { status: 'Pending' })) setEditing(false)
          }}
        >
          <Clock3 size={16} /> Pending
        </button>
        <button
          className="primary"
          ref={completeButton}
          type="button"
          aria-pressed={ticket.status === 'Completed'}
          aria-expanded={editing}
          onClick={() => setEditing(true)}
        >
          <CheckCircle2 size={16} /> Completed
        </button>
      </div>
      {editing ? (
        <form className="feedback-form" onSubmit={saveFeedback}>
          <label>
            Customer feedback *
            <textarea
              name="feedback"
              rows="3"
              required
              autoFocus
              defaultValue={ticket.feedback ?? ''}
              onInput={event => event.target.setCustomValidity('')}
            />
          </label>
          <div className="actions">
            <button className="primary" type="submit">Save feedback</button>
            <button type="button" onClick={finishEditing}>Cancel</button>
          </div>
        </form>
      ) : ticket.feedback && (
        <div className="saved-feedback">
          <strong>Customer feedback</strong>
          <p>{ticket.feedback}</p>
        </div>
      )}
    </>
  )
}

function HistoryEntry({ ticket, expanded, onUpdate, onAction }) {
  const date = ticket.date.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  })

  return (
    <details open={expanded}>
      <summary>
        <div className="job-heading">
          <strong><Ticket size={18} /> {ticket.id}</strong>
          <time dateTime={ticket.date.toISOString()}>
            <CalendarDays size={14} /> {date}
          </time>
        </div>
        <div className="job-badges">
          <PriorityBadge ticket={ticket} />
          <span className="history-status" data-status={ticket.status} aria-live="polite">
            {ticket.status}
          </span>
        </div>
        <ChevronDown className="history-chevron" size={18} />
      </summary>
      <div className="history-info">
        <div className="line">
          <h3>{ticket.requestType}</h3>
          <TicketActions ticket={ticket} onAction={onAction} />
        </div>
        <p>{ticket.issue}</p>
        <TicketFields ticket={ticket} fields={serviceFields} />
        <TicketFields ticket={ticket} fields={contactFields} />
        <TicketStatus ticket={ticket} onUpdate={onUpdate} />
      </div>
    </details>
  )
}

export default function TicketHistory({ customer, tickets, onClose, onStatusChange, onAction }) {
  const dialog = useRef(null)
  const [newestFirst, setNewestFirst] = useState(true)
  const key = customerKey(customer)
  const history = tickets
    .filter(ticket => ticket.type === customer.type && customerKey(ticket) === key)
    .sort((a, b) => newestFirst ? b.date - a.date : a.date - b.date)
  const initials = customer.name.trim().split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()
  const SortIcon = newestFirst ? ArrowDownWideNarrow : ArrowUpNarrowWide

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog
      className="ticket-history"
      ref={dialog}
      aria-labelledby="history-title history-customer"
      onClose={onClose}
    >
      <div className="history-header">
        <span className="customer-initials" aria-hidden="true">{initials}</span>
        <div>
          <h2 id="history-customer">{customer.name}</h2>
          <p>{customer.type}{customer.customer && ` · ${customer.customer}`}</p>
        </div>
        <button aria-label="Close history" onClick={() => dialog.current.close()}>
          <X size={20} />
        </button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <h2 id="history-title">Ticket history <span>{history.length}</span></h2>
          {history.length > 1 && (
            <button onClick={() => setNewestFirst(!newestFirst)}>
              <SortIcon size={16} />
              {newestFirst ? 'Newest first' : 'Oldest first'}
            </button>
          )}
        </div>
        {history.map((ticket, index) => (
          <HistoryEntry
            key={ticket.id}
            ticket={ticket}
            expanded={index === 0}
            onUpdate={onStatusChange}
            onAction={onAction}
          />
        ))}
      </div>
    </dialog>
  )
}
