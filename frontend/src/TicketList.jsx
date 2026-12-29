import { BadgeCheck, CalendarDays, CheckCircle2, CircleDashed, Clock3, Flag, MessageCircle } from 'lucide-react'
import { TicketActions } from './TicketActions.jsx'
import CustomerPages from './CustomerPages.jsx'
import RecordTools from './RecordTools.jsx'
import './TicketList.css'

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' })

function CustomerApproval({ state }) {
  const approved = state === 'approved'
  const Icon = approved ? BadgeCheck : CircleDashed
  return (
    <span className="row-approval">
      <span className="row-approval-label">Customer approval</span>
      <span className="row-approval-value" data-approved={approved}>
        <Icon size={15} aria-hidden="true" />{approved ? 'Approved' : 'Not approved'}
      </span>
    </span>
  )
}

function TicketRow({ ticket, grid, onViewTickets, onAction }) {
  const displayName = ticket.name.trim() || 'Unnamed customer'
  const initials = displayName.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
  const avatar = <span className="row-avatar" aria-hidden="true">{initials}</span>
  const id = <strong>{ticket.id}</strong>
  const date = dateFormat.format(ticket.date)
  const time = timeFormat.format(ticket.date)
  const timestamp = ticket.date.toISOString()
  return (
    <article>
      {grid ? (
        <>
          <div className="row-customer">
            {avatar}
            <div>
              <h3>{displayName}</h3>
              <div className="row-meta">{ticket.id}</div>
            </div>
          </div>
          <div className="card-issue">
            <MessageCircle size={16} aria-hidden="true" />
            <span className="ticket-issue" title={ticket.issue}>{ticket.issue || '—'}</span>
          </div>
          <div className="card-details">
            <time dateTime={timestamp}>
              <span><CalendarDays size={15} aria-hidden="true" />{date}</span>
              <span><Clock3 size={15} aria-hidden="true" />{time}</span>
            </time>
            <span className="ticket-priority" data-priority={ticket.priority}>
              <Flag size={15} aria-hidden="true" />{ticket.priority || 'Priority not set'}
            </span>
            <CustomerApproval state={ticket.customerApproval} />
          </div>
        </>
      ) : (
        <>
          <div className="row-meta" data-long={ticket.id.length > 9} title={ticket.id}>{id}</div>
          <div className="ticket-person">{avatar}<h3>{displayName}</h3></div>
          <span className="ticket-issue" title={ticket.issue}>{ticket.issue || '—'}</span>
          <time dateTime={timestamp}>{date}<span>{time}</span></time>
          <span className="ticket-priority" data-priority={ticket.priority}>{ticket.priority || '—'}</span>
        </>
      )}
      <span className="ticket-state" data-status={ticket.status}>
        {ticket.status === 'Pending' && <Clock3 aria-hidden="true" size={15} />}
        {ticket.status === 'Completed' && <CheckCircle2 aria-hidden="true" size={15} />}
        {ticket.status}
      </span>
      {!grid && <CustomerApproval state={ticket.customerApproval} />}
      <TicketActions ticket={ticket} onViewTickets={onViewTickets} onAction={onAction} />
    </article>
  )
}

export default function TicketList({ list, tools, ...actions }) {
  const { rows, error, retry, total } = list
  const grid = tools.layout.view === 'grid'
  return (
    <section className="panel results" aria-label="Ticket history" data-view={tools.layout.view}>
      <div className="history-title">
        <h2>All tickets {rows && <span role="status">{total}</span>}</h2>
        <RecordTools {...tools} register defaultLabel="Newest first" />
      </div>
      {error && (
        <div role="alert" className="line panel">
          {error}
          <button className="secondary" onClick={retry}>Retry</button>
        </div>
      )}
      {list.loading && <p className="empty-history" role="status">Loading...</p>}
      {rows && !total && <p className="empty-history">No matching tickets</p>}
      <div className="ticket-rows">
        {!grid && rows?.length > 0 && (
          <div className="ticket-columns" aria-hidden="true">
            <span>Ticket Number</span><span>Customer</span><span>Issue</span><span>Date &amp; time</span>
            <span>Priority</span><span>Status</span><span>Customer approval</span><span>Actions</span>
          </div>
        )}
        {rows?.map(row => (
          <TicketRow key={row.id} ticket={{ ...row, date: new Date(row.date) }} grid={grid} {...actions} />
        ))}
      </div>
      <CustomerPages directory={list} size={list.size} item="ticket" label="Ticket history pages" />
    </section>
  )
}
