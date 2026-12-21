import { useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Ticket,
  X,
} from 'lucide-react'
import { contactFields, serviceFields, TicketFields } from './TicketFields.jsx'
import { customerKey } from './tickets.js'
import { useRecordPage } from './usePages.js'
import Pagination from './Pagination.jsx'
import TicketDetail from './TicketDetail.jsx'
import RecordTools from './RecordTools.jsx'
import './TicketHistory.css'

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

  async function saveCompletion(event) {
    event.preventDefault()
    const feedback = event.currentTarget.elements.feedback.value.trim()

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
        <form className="feedback-form" onSubmit={saveCompletion}>
          <label>
            Customer feedback (optional)
            <textarea
              name="feedback"
              rows="3"
              autoFocus
              defaultValue={ticket.feedback ?? ''}
            />
          </label>
          <div className="actions">
            <button className="primary" type="submit">Save as completed</button>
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

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit',
})

function HistoryEntry({ ticket, expanded, onUpdate, onReport }) {
  const [opened, setOpened] = useState(expanded)
  const date = dateFormat.format(ticket.date)

  return (
    <details
      open={expanded}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}
    >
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
      {(expanded || opened) && (
        <TicketDetail ticket={ticket}>
          {(detail) => (
            <HistoryInfo ticket={detail} onReport={onReport} onUpdate={onUpdate} />
          )}
        </TicketDetail>
      )}
    </details>
  )
}

function HistoryInfo({ ticket, onReport, onUpdate }) {
  return (
    <div className="history-info">
      <div className="line">
        <h3>{ticket.requestType}</h3>
        <button
          type="button"
          className="secondary report-button"
          aria-haspopup="dialog"
          onClick={() => onReport(ticket)}
        >
          <FileText size={16} aria-hidden="true" />
          Service Report
        </button>
      </div>
      {ticket.issue && <p>{ticket.issue}</p>}
      <TicketFields ticket={ticket} fields={serviceFields} />
      <TicketFields ticket={ticket} fields={contactFields} />
      <TicketStatus ticket={ticket} onUpdate={onUpdate} />
    </div>
  )
}

export default function TicketHistory({
  customer,
  onClose,
  onStatusChange,
  onReport,
}) {
  const dialog = useRef(null)
  const [options, setOptions] = useState({})
  const key = customerKey(customer)
  const [updates, setUpdates] = useState(new Map())
  const { data, error, retry, pagination, total } = useRecordPage('/tickets/history', {
    params: { key, ...options },
    revision: options.statuses?.length || options.sort === 'status' ? updates : 0,
  })
  const history = (data?.rows ?? [])
    .map(row => ({ ...row, ...updates.get(row.id), date: new Date(row.date) }))

  async function update(id, changes) {
    if (!await onStatusChange(id, changes)) return false
    setUpdates(previous => new Map(previous).set(id, { ...previous.get(id), ...changes }))
    return true
  }

  const displayName = customer.name.trim() || 'Unnamed customer'
  const initials = displayName.split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()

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
          <h2 id="history-customer">{displayName}</h2>
        </div>
        <button aria-label="Close history" onClick={() => dialog.current.close()}>
          <X size={20} />
        </button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <h2 id="history-title">Ticket history <span>{total}</span></h2>
          <RecordTools module="activity" options={options} onChange={setOptions} />
        </div>
        <Pagination label="View Tickets pages" pagination={pagination} />
        {error && <div role="alert">{error}<button onClick={retry}>Retry</button></div>}
        {!error && !data && <p role="status">Loading...</p>}
        {data && !history.length && <p>No matching tickets</p>}
        {history.map((ticket, index) => (
          <HistoryEntry
            key={ticket.id}
            ticket={ticket}
            expanded={index === 0}
            onUpdate={update}
            onReport={onReport}
          />
        ))}
      </div>
    </dialog>
  )
}
