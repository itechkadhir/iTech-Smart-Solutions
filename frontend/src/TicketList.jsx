import { requestTypeLabel } from './tickets.js'
import { History } from 'lucide-react'
import { TicketActions } from './TicketActions.jsx'
import { PriorityBadge } from './TicketHistory.jsx'
import Pagination from './Pagination.jsx'
import RecordTools from './RecordTools.jsx'
import './TicketList.css'

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function TicketRow({ ticket, onViewTickets, onAction }) {
  const displayName = ticket.name.trim() || 'Unnamed customer'
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()

  return (
    <article>
      <div className="row-customer">
        <span className="row-avatar" aria-hidden="true">
          {initials}
        </span>
        <div>
          <h3>{displayName}</h3>
          <div className="row-meta">
            <strong>{ticket.id}</strong>
            <time dateTime={ticket.date.toISOString()}>
              {dateFormat.format(ticket.date)}
            </time>
            {ticket.requestType && (
              <span data-request-type={ticket.requestType}>{requestTypeLabel(ticket.requestType)}</span>
            )}
            {typeof ticket.approved === 'boolean' && (
              <span data-approved={ticket.approved}>
                {ticket.approved ? 'Approved' : 'Not approved'}
              </span>
            )}
          </div>
        </div>
        <PriorityBadge ticket={ticket} />
      </div>
      <TicketActions ticket={ticket} onViewTickets={onViewTickets} onAction={onAction} />
    </article>
  )
}

export default function TicketList({ list, tools, ...actions }) {
  const { data, error, retry, total } = list
  return (
    <section
      className="panel results"
      aria-label="Ticket history"
      data-view={tools.layout.view}
    >
      <div className="history-title">
        <h2>
          <History size={19} aria-hidden="true" /> Ticket history
          {data && (
            <span role="status">
              {total} {total === 1 ? 'ticket' : 'tickets'}
            </span>
          )}
        </h2>
        <RecordTools {...tools} />
      </div>
      <Pagination label="Ticket history pages" pagination={list.pagination} />
      {error && <ReadError error={error} retry={retry} />}
      {!error && !data && (
        <p className="empty-history" role="status">
          Loading...
        </p>
      )}
      {data && !total && <p className="empty-history">No matching tickets</p>}
      {data && <TicketRows rows={data.rows} {...actions} />}
    </section>
  )
}

function ReadError({ error, retry }) {
  return (
    <div role="alert" className="line panel">
      {error}
      <button className="secondary" onClick={retry}>
        Retry
      </button>
    </div>
  )
}

function TicketRows({ rows, ...actions }) {
  return (
    <div className="ticket-rows">
      {rows.map((row) => (
        <TicketRow
          key={row.id}
          ticket={{ ...row, date: new Date(row.date) }}
          {...actions}
        />
      ))}
    </div>
  )
}
