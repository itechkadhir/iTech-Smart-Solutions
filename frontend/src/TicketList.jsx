import { useState } from 'react'
import { Eye, History } from 'lucide-react'
import { TicketActions } from './TicketActions.jsx'
import { PriorityBadge } from './TicketHistory.jsx'
import Pagination from './Pagination.jsx'
import RecordTools from './RecordTools.jsx'
import './TicketList.css'

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function TicketRow({ ticket, grid, onViewTickets, onAction }) {
  const [fullIssue, setFullIssue] = useState(false)
  const longIssue = grid && ticket.issue?.length > 120
  const name = ticket.name.trim()
  const displayName = name || 'Unnamed customer'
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
          </div>
        </div>
        <div className="row-badges">
          {ticket.status !== 'New' && (
            <span className="history-status" data-status={ticket.status}>
              {ticket.status}
            </span>
          )}
          <PriorityBadge ticket={ticket} />
        </div>
      </div>

      <div className="row-request">
        <strong>{ticket.requestType}</strong>
        {ticket.issue && (
          <p>{longIssue && !fullIssue ? ticket.issue.slice(0, 120) + '…' : ticket.issue}</p>
        )}
        {longIssue && (
          <button
            type="button"
            className="issue-toggle"
            aria-expanded={fullIssue}
            onClick={() => setFullIssue(!fullIssue)}
          >
            {fullIssue ? 'Show less' : 'Read full issue'}
          </button>
        )}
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

export default function TicketList({ list, tools, ...actions }) {
  const { data, error, retry, total } = list
  const grid = tools.layout.view === 'grid'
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
      {data && <TicketRows rows={data.rows} grid={grid} {...actions} />}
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
