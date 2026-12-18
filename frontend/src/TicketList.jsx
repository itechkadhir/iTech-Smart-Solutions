import { useState } from 'react'
import { ChevronDown, Eye, History } from 'lucide-react'
import { TicketActions } from './TicketActions.jsx'
import { PriorityBadge } from './TicketHistory.jsx'
import './TicketList.css'

function TicketRow({ ticket, onViewTickets, onAction }) {
  const name = ticket.name.trim()
  const displayName = name || 'Unnamed customer'
  const initials = displayName.split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()

  return (
    <article>
      <div className="row-customer">
        <span className="row-avatar" aria-hidden="true">{initials}</span>
        <div>
          <h3>{displayName}</h3>
          <div className="row-meta">
            <strong>{ticket.id}</strong>
            <time dateTime={ticket.date.toISOString()}>
              {ticket.date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
          </div>
        </div>
        <div className="row-badges">
          <span className="history-status" data-status={ticket.status}>{ticket.status}</span>
          <PriorityBadge ticket={ticket} />
        </div>
      </div>

      <div className="row-request">
        <strong>{ticket.requestType}</strong>
        {ticket.issue && <p>{ticket.issue}</p>}
      </div>

      <div className="history-actions">
        <button
          type="button"
          className="primary"
          aria-label={`View Tickets for ${name || ticket.id}`}
          aria-haspopup="dialog"
          onClick={() => onViewTickets(ticket)}
        >
          <Eye size={16} /> View Tickets
        </button>
        <TicketActions ticket={ticket} onAction={onAction} />
      </div>
    </article>
  )
}

export default function TicketList({ rows, filterKey, ...actions }) {
  return (
    <section className="panel results" aria-label="Ticket history">
      <div className="history-title">
        <h2>
          <History size={19} aria-hidden="true" /> Ticket history
          <span role="status">{rows.length} {rows.length === 1 ? 'ticket' : 'tickets'}</span>
        </h2>
      </div>
      <HistoryRows key={filterKey} rows={rows} {...actions} />
    </section>
  )
}

function HistoryRows({ rows, onViewTickets, onAction }) {
  const [showAll, setShowAll] = useState(false)
  const history = [...rows].sort((a, b) => b.date - a.date)
  const visibleTickets = showAll ? history : history.slice(0, 1)

  return (
    <>
      {!history.length && <p className="empty-history">No matching tickets</p>}
      {visibleTickets.map(ticket => (
        <TicketRow
          key={ticket.id}
          ticket={ticket}
          onViewTickets={onViewTickets}
          onAction={onAction}
        />
      ))}
      {history.length > 1 && (
        <button
          type="button"
          className="history-toggle"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? 'Show less' : `Show more (${history.length - 1})`}
          <ChevronDown size={16} />
        </button>
      )}
    </>
  )
}
