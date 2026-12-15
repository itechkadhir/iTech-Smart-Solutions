import { useRef, useState } from 'react'
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Eye,
  Phone,
  Plus,
  Search,
  TicketPlus,
} from 'lucide-react'
import { completionSummary, customerKey, fiscalYear, fiscalYears, ticketGroups } from './tickets.js'
import { sampleTickets } from './sampleTickets.js'
import './tickets.css'
import CustomerType from './CustomerType.jsx'
import NewTicket from './NewTicket.jsx'
import TicketHistory, { PriorityBadge } from './TicketHistory.jsx'

const icons = [TicketPlus, Clock3, CalendarDays, CalendarRange]

function PeriodPicker({ years, period, onChange }) {
  const picker = useRef(null)
  const options = years.map(year => ({
    value: String(year),
    label: 'FY ' + year + '\u2013' + (year + 1),
  }))
  options.push({ value: 'custom', label: 'Custom range' })
  const selected = options.find(option => option.value === period)

  function closePicker() {
    picker.current.open = false
    picker.current.querySelector('summary').focus({ preventScroll: true })
  }

  return (
    <>
      <select
        className="fiscal-year"
        aria-label="Overall completion period"
        value={period}
        onChange={event => onChange(event.target.value)}
      >
        {options.map(({ value, label }) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
      <details
        className="mobile-period"
        ref={picker}
        onKeyDown={event => {
          if (event.key === 'Escape') closePicker()
        }}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
            event.currentTarget.open = false
          }
        }}
      >
        <summary>
          <CalendarRange size={17} aria-hidden="true" />
          {selected.label}
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <div role="group" aria-label="Overall completion period">
          {options.map(({ value, label }) => (
            <button
              type="button"
              key={value}
              aria-pressed={value === period}
              onClick={() => {
                onChange(value)
                closePicker()
              }}
            >
              {label}
              {value === period && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </details>
    </>
  )
}

function OverallCompletion({ tickets, years }) {
  const [period, setPeriod] = useState(() => String(fiscalYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const custom = period === 'custom'
  const start = custom ? from : period + '-04-01'
  const end = custom ? to : (Number(period) + 1) + '-03-31'
  const valid = start && end && start <= end
  const summary = valid ? completionSummary(tickets, start, end) : null

  return (
    <section className="panel">
      <div className="line">
        <h2>Overall completion</h2>
        <PeriodPicker years={years} period={period} onChange={setPeriod} />
      </div>

      {custom && (
        <div className="completion-dates">
          <label>
            From
            <input type="date" value={from} onChange={event => setFrom(event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={to} onChange={event => setTo(event.target.value)} />
          </label>
        </div>
      )}

      <div className="completion" aria-live="polite">
        {summary ? (
          <>
            <div className="ring" style={{ '--progress': summary.percent + '%' }}>
              <strong>{summary.percent}%</strong>
            </div>
            <span>
              {summary.total
                ? `${summary.completed} of ${summary.total} completed`
                : 'No tickets for this period'}
            </span>
          </>
        ) : (
          <p>{from && to ? 'End date must be on or after the start date.' : 'Choose both dates to see completion.'}</p>
        )}
      </div>
    </section>
  )
}

function Overview({ tickets, years, filter, onFilter }) {
  return (
    <>
      <section className="panel">
        <h2>Ticket overview</h2>
        {Object.entries(ticketGroups(tickets)).map(([label, group], index) => {
          const Icon = icons[index]
          return (
            <button
              key={label}
              className="metric"
              aria-pressed={filter === label}
              onClick={() => onFilter(filter === label ? '' : label)}
            >
              <Icon size={18} />
              {label}
              <strong>{group.length}</strong>
              <ChevronRight size={16} />
            </button>
          )
        })}
      </section>

      <OverallCompletion tickets={tickets} years={years} />
    </>
  )
}

const searchFilters = [
  { key: 'status', label: 'Status', all: 'All statuses' },
  { key: 'department', label: 'Department', all: 'All departments' },
  { key: 'requestType', label: 'Request type', all: 'All request types' },
]

function TicketFilters({ tickets }) {
  return searchFilters.map(({ key, label, all }) => {
    const values = tickets.map(ticket => ticket[key]).filter(Boolean)
    const options = [...new Set(values)].sort((a, b) => a.localeCompare(b))

    return (
      <label key={key}>
        {label}
        <select name={key}>
          <option value="">{all}</option>
          {options.map(option => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      </label>
    )
  })
}

function TicketList({ rows, type, onNewTicket, onViewTickets }) {
  const history = [...rows].sort((a, b) => b.date - a.date)

  return (
    <div className="results">
      <h2>{type ? type + " ticket history" : "Ticket history"}</h2>
      <p role="status">
        {rows.length ? `${rows.length} matching ticket${rows.length === 1 ? '' : 's'}` : 'No matching tickets'}
      </p>
      {history.map(ticket => (
        <article key={ticket.id}>
          <div>
            <strong>{ticket.name}</strong>
            <p>{ticket.type} · {ticket.requestType}</p>
            <PriorityBadge priority={ticket.priority} />
            <p>{ticket.issue}</p>
            <details>
              <summary>Ticket details</summary>
              {ticket.feedback && <p>Customer feedback: {ticket.feedback}</p>}
              {ticket.department && <p>Department: {ticket.department}</p>}
              {ticket.customer && <p>Customer ID: {ticket.customer}</p>}
              {ticket.contact && <p>Contact person: {ticket.contact}</p>}
              {ticket.mobile && <p>Mobile: {ticket.mobile}</p>}
              {ticket.email && <p>Email: {ticket.email}</p>}
              {ticket.address && <p>Address: {ticket.address}</p>}
              {ticket.product && <p>Product: {ticket.product}</p>}
              {ticket.brand && <p>Brand: {ticket.brand}</p>}
              {ticket.model && <p>Model: {ticket.model}</p>}
            </details>
          </div>
          <div>
            <strong>{ticket.id}</strong>
            <p>{ticket.date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
          <div className="history-actions">
            <span>{ticket.status}</span>
            <div className="row-buttons">
              <button
                type="button"
                className="secondary"
                aria-label={`View Tickets for ${ticket.name}`}
                aria-haspopup="dialog"
                onClick={() => onViewTickets(ticket)}
              >
                <Eye size={16} aria-hidden="true" /> View Tickets
              </button>
              <button
                type="button"
                className="secondary"
                aria-label={`New Ticket for ${ticket.name}`}
                aria-haspopup="dialog"
                onClick={() => onNewTicket(ticket)}
              >
                <Plus size={16} aria-hidden="true" /> New Ticket
              </button>
            </div>
          </div>
        </article>
      ))}
    </div>
  )
}

export default function ServiceTickets({ creating }) {
  const [tickets, setTickets] = useState(sampleTickets)
  const [historyCustomer, setHistoryCustomer] = useState(null)
  const [sourceTicket, setSourceTicket] = useState(null)
  const [showPhone, setShowPhone] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [type, setType] = useState('Individual')
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState(null)
  const form = useRef(null)

  function togglePhone() {
    if (showPhone && query?.mobile) {
      setQuery({ ...query, mobile: '' })
    }
    setShowPhone(!showPhone)
  }

  function clearSearch() {
    setShowPhone(false)
    setFilter('')
    setQuery(null)
    form.current?.reset()
  }

  function closeTicket() {
    setSourceTicket(null)
    if (creating) window.location.hash = 'tickets'
  }

  function updateStatus(id, changes) {
    setTickets(current => current.map(ticket =>
      ticket.id === id ? { ...ticket, ...changes } : ticket
    ))
  }

  function createTicket(data) {
    const ticket = {
      ...data,
      status: 'New',
    }
    if (sourceTicket && !data.customer.trim() && !sourceTicket.customer?.trim()
      && data.type === sourceTicket.type && data.name === sourceTicket.name) {
      ticket.historyKey = customerKey(sourceTicket)
    }

    setTickets([ticket, ...tickets])
    closeTicket()
    clearSearch()
    if (sourceTicket) {
      setExpanded(true)
      setType(ticket.type)
      setQuery({ name: '' })
    } else {
      setExpanded(false)
      setFilter('New tickets')
    }
  }

  function search(event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setQuery({
      ...fields,
      name: fields.name.trim().toLowerCase(),
      mobile: fields.mobile?.replace(/\D/g, ''),
    })
  }

  const matches = query === null ? tickets : tickets.filter(ticket => {
    if (ticket.type !== type || !ticket.name.toLowerCase().includes(query.name)) {
      return false
    }
    if (query.mobile && !ticket.mobile?.replace(/\D/g, '').includes(query.mobile)) {
      return false
    }
    return searchFilters.every(({ key }) => !query[key] || ticket[key] === query[key])
  })
  const rows = filter ? ticketGroups(matches)[filter] : matches

  return (
    <div className="tickets">
      <div className="line">
        <h1>Service Tickets</h1>
        <small>Includes sample tickets</small>
      </div>
      <div className="overview">
        <Overview
          tickets={matches}
          years={fiscalYears(tickets)}
          filter={filter}
          onFilter={setFilter}
        />
        <section className="panel search-panel">
          <div className="line">
            <button
              className="primary search-toggle"
              aria-expanded={expanded}
              aria-controls="ticket-search"
              onClick={() => {
                setExpanded(!expanded)
                clearSearch()
                if (!expanded) setQuery({ name: '' })
              }}
            >
              <Search size={17} /> Search <ChevronDown size={16} />
            </button>
            <button
              type="button"
              className="secondary"
              aria-haspopup="dialog"
              onClick={() => {
                window.location.hash = 'new-ticket'
              }}
            >
              <Plus size={18} aria-hidden="true" /> New Ticket
            </button>
          </div>
          <div id="ticket-search" hidden={!expanded}>
            <div className="search-options">
              <CustomerType
                value={type}
                onChange={next => {
                  if (next === type) return
                  setType(next)
                  setShowPhone(false)
                  setQuery({ name: '' })
                }}
              />
              <button
                type="button"
                className="phone-toggle"
                aria-expanded={showPhone}
                aria-controls="phone-search"
                onClick={togglePhone}
              >
                <Phone size={16} aria-hidden="true" />
                {showPhone ? 'Remove phone filter' : 'Search by phone'}
              </button>
            </div>
            <form
              key={type}
              ref={form}
              onSubmit={search}
              onChange={event => {
                if (event.target.tagName === 'SELECT') event.currentTarget.requestSubmit()
              }}
            >
              <label>
                {type === 'Company' ? 'Company name' : 'Customer name'}
                <input name="name" />
              </label>
              {showPhone && (
                <label id="phone-search">
                  Phone number
                  <input
                    name="mobile"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    autoFocus
                    pattern=".*[0-9].*"
                    title="Enter at least one digit"
                  />
                </label>
              )}
              <TicketFilters tickets={tickets} />
              <div className="actions">
                <button className="primary" type="submit">Search tickets</button>
                <button type="button" onClick={clearSearch}>Clear</button>
                {filter && <small>{filter}</small>}
              </div>
            </form>
          </div>
          {(filter || query !== null) && (
            <TicketList
              rows={rows}
              type={query !== null ? type : null}
              onNewTicket={setSourceTicket}
              onViewTickets={setHistoryCustomer}
            />
          )}
        </section>
      </div>
      {historyCustomer && (
        <TicketHistory
          customer={historyCustomer}
          tickets={tickets}
          onStatusChange={updateStatus}
          onClose={() => setHistoryCustomer(null)}
        />
      )}
      {(creating || sourceTicket) && (
        <NewTicket
          tickets={tickets}
          initialType={sourceTicket?.type ?? (expanded ? type : 'Individual')}
          sourceTicket={sourceTicket}
          onClose={closeTicket}
          onCreate={createTicket}
        />
      )}
    </div>
  )
}


