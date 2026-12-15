import { useState } from 'react'
import { ChevronDown, Eye, History, Plus } from 'lucide-react'
import CustomerType from './CustomerType.jsx'
import { TicketActions } from './TicketActions.jsx'
import { PriorityBadge } from './TicketHistory.jsx'
import './TicketList.css'

const detailFields = [
  ['department', 'Department'],
  ['customer', 'Customer ID'],
  ['contact', 'Contact person'],
  ['mobile', 'Mobile number'],
  ['email', 'Email'],
  ['address', 'Address'],
  ['product', 'Product'],
  ['brand', 'Brand'],
  ['model', 'Model number'],
  ['feedback', 'Customer feedback'],
]

function TicketDetails({ ticket }) {
  const fields = detailFields.filter(([key]) => ticket[key])
  if (!fields.length) return null

  return (
    <details className="row-details">
      <summary>Ticket details <ChevronDown size={15} /></summary>
      <dl>
        {fields.map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{ticket[key]}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function TicketRow({ ticket, onNewTicket, onViewTickets, onAction }) {
  const initials = ticket.name.trim().split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()

  return (
    <article>
      <div className="row-customer">
        <span className="row-avatar" aria-hidden="true">{initials}</span>
        <div>
          <h3>{ticket.name}</h3>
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
        <p>{ticket.issue}</p>
        <TicketDetails ticket={ticket} />
      </div>

      <div className="history-actions">
        <div className="row-buttons">
          <button
            type="button"
            className="primary"
            aria-label={`View Tickets for ${ticket.name}`}
            aria-haspopup="dialog"
            onClick={() => onViewTickets(ticket)}
          >
            <Eye size={16} /> View Tickets
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={`New Ticket for ${ticket.name}`}
            aria-haspopup="dialog"
            onClick={() => onNewTicket(ticket)}
          >
            <Plus size={16} /> New Ticket
          </button>
        </div>
        <TicketActions ticket={ticket} onAction={onAction} />
      </div>
    </article>
  )
}

export default function TicketList({ rows, type, onTypeChange, filterKey, ...actions }) {
  return (
    <section className="panel results" data-type={type} aria-label="Ticket history">
      <div className="history-title">
        <h2>
          <History size={19} aria-hidden="true" /> Ticket history
          <span role="status">{rows.length} {rows.length === 1 ? 'ticket' : 'tickets'}</span>
        </h2>
        <CustomerType value={type} onChange={onTypeChange} />
      </div>
      <HistoryRows key={filterKey} rows={rows} {...actions} />
    </section>
  )
}

function HistoryRows({ rows, onNewTicket, onViewTickets, onAction }) {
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
          onNewTicket={onNewTicket}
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
