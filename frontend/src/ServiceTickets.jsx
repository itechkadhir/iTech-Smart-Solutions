import ChoicePicker from './ChoicePicker'
import { useRef, useState } from 'react'
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Phone,
  Plus,
  Search,
  TicketPlus,
} from 'lucide-react'
import { completionSummary, customerKey, fiscalYear, fiscalYears, ticketGroups } from './tickets.js'
import { sampleTickets } from './sampleTickets.js'
import './tickets.css'
import CustomerType from './CustomerType.jsx'
import { DeleteTicket } from './TicketActions.jsx'
import NewTicket from './NewTicket.jsx'
import TicketList from './TicketList.jsx'
import TicketHistory from './TicketHistory.jsx'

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

function OverallCompletion({ tickets, years, type, onTypeChange }) {
  const [period, setPeriod] = useState(() => String(fiscalYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const custom = period === 'custom'
  const start = custom ? from : period + '-04-01'
  const end = custom ? to : (Number(period) + 1) + '-03-31'
  const valid = start && end && start <= end
  const selected = type === 'All' ? tickets : tickets.filter(ticket => ticket.type === type)
  const summary = valid ? completionSummary(selected, start, end) : null

  return (
    <section className="panel">
      <div className="line">
        <h2>Overall completion</h2>
        <PeriodPicker years={years} period={period} onChange={setPeriod} />
      </div>

      <div className="customer-type completion-type" role="group" aria-label="Overall completion customer type">
        {['All', 'Individual', 'Company'].map(option => (
          <button
            key={option}
            type="button"
            aria-pressed={type === option}
            onClick={() => onTypeChange(option)}
          >
            {option}
          </button>
        ))}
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

function TicketOverview({ tickets, filter, onFilter }) {
  return (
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
  )
}

const searchFilters = [
  { key: 'status', label: 'Status', all: 'All statuses' },
  { key: 'department', label: 'Department', all: 'All departments' },
  { key: 'requestType', label: 'Request type', all: 'All request types' },
]

function TicketFilters({ tickets, query, onFilter }) {
  return searchFilters.map(({ key, label, all }) => {
    const values = tickets.map(ticket => ticket[key]).filter(Boolean)
    const options = [...new Set(values)].sort((a, b) => a.localeCompare(b))

    return (
      <ChoicePicker
        key={key}
        name={key}
        label={label}
        value={query?.[key] ?? ''}
        options={[{ value: '', label: all }, ...options.map(value => ({ value, label: value }))]}
        onChange={value => onFilter(key, value)}
      />
    )
  })
}

export default function ServiceTickets({ creating }) {
  const [tickets, setTickets] = useState(sampleTickets)
  const [action, setAction] = useState(null)
  const editing = action?.mode === 'edit' ? action.ticket : null
  const [historyCustomer, setHistoryCustomer] = useState(null)
  const [sourceTicket, setSourceTicket] = useState(null)
  const [showPhone, setShowPhone] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [type, setType] = useState('Individual')
  const [completionType, setCompletionType] = useState('All')
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState(null)
  const form = useRef(null)

  function selectType(next) {
    if (next === type) return
    setType(next)
    if (expanded) setCompletionType(next)
    setShowPhone(false)
    setQuery(expanded ? { name: '' } : null)
  }

  function togglePhone() {
    if (showPhone && query?.mobile) {
      setQuery({ ...query, mobile: '' })
    }
    setShowPhone(!showPhone)
  }

  function clearSearch() {
    setCompletionType('All')
    setShowPhone(false)
    setFilter('')
    setQuery(null)
    form.current?.reset()
  }

  function closeTicket() {
    setAction(null)
    setSourceTicket(null)
    if (creating) window.location.hash = 'tickets'
  }

  function updateTicket(id, changes) {
    setTickets(current => current.map(ticket =>
      ticket.id === id ? { ...ticket, ...changes } : ticket
    ))
  }

  function deleteTicket() {
    setTickets(current => current.filter(ticket => ticket.id !== action.ticket.id))
    setAction(null)
    setHistoryCustomer(null)
  }

  function saveTicket(data) {
    if (editing) {
      const sameCustomer = editing.type === data.type
        && editing.name === data.name
        && editing.customer?.trim() === data.customer.trim()
      updateTicket(editing.id, {
        ...data,
        historyKey: sameCustomer ? customerKey(editing) : undefined,
      })
      setHistoryCustomer(null)
      selectType(data.type)
      closeTicket()
      return
    }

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
    setExpanded(false)
    setType(ticket.type)
  }

  function applySearch(key, value) {
    if (!form.current.reportValidity()) return
    setCompletionType(type)
    const fields = Object.fromEntries(new FormData(form.current))
    if (key) fields[key] = value
    setQuery({
      ...fields,
      name: fields.name.trim().toLowerCase(),
      mobile: fields.mobile?.replace(/\D/g, ''),
    })
  }

  const filteredTickets = query === null ? tickets : tickets.filter(ticket => {
    if (!ticket.name.toLowerCase().includes(query.name)) {
      return false
    }
    if (query.mobile && !ticket.mobile?.replace(/\D/g, '').includes(query.mobile)) {
      return false
    }
    return searchFilters.every(({ key }) => !query[key] || ticket[key] === query[key])
  })
  const matches = query === null
    ? tickets
    : filteredTickets.filter(ticket => ticket.type === type)
  const rows = filter ? ticketGroups(matches)[filter] : matches
  const historyRows = rows.filter(ticket => ticket.type === type)

  return (
    <div className="tickets">
      <div className="line">
        <h1>Service Tickets</h1>
        <small>Includes sample tickets</small>
      </div>
      <div className="overview">
        <TicketOverview tickets={matches} filter={filter} onFilter={setFilter} />
        <OverallCompletion
          tickets={filteredTickets}
          years={fiscalYears(tickets)}
          type={completionType}
          onTypeChange={setCompletionType}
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
                if (!expanded) {
                  setCompletionType(type)
                  setQuery({ name: '' })
                }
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
              <CustomerType value={type} onChange={selectType} />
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
              onSubmit={event => {
                event.preventDefault()
                applySearch()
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
              <TicketFilters tickets={tickets} query={query} onFilter={applySearch} />
              <div className="actions">
                <button className="primary" type="submit">Search tickets</button>
                <button type="button" onClick={clearSearch}>Clear</button>
                {filter && <small>{filter}</small>}
              </div>
            </form>
          </div>
        </section>
      </div>
      <TicketList
        rows={historyRows}
        type={type}
        onTypeChange={selectType}
        filterKey={JSON.stringify([type, filter, query])}
        onNewTicket={setSourceTicket}
        onViewTickets={setHistoryCustomer}
        onAction={setAction}
      />
      {historyCustomer && (
        <TicketHistory
          customer={historyCustomer}
          tickets={tickets}
          onStatusChange={updateTicket}
          onAction={setAction}
          onClose={() => setHistoryCustomer(null)}
        />
      )}
      {action?.mode === 'delete' && (
        <DeleteTicket
          ticket={action.ticket}
          onCancel={() => setAction(null)}
          onConfirm={deleteTicket}
        />
      )}
      {(creating || sourceTicket || editing) && (
        <NewTicket
          tickets={tickets}
          editing={editing}
          initialType={editing?.type ?? sourceTicket?.type ?? type}
          sourceTicket={sourceTicket}
          onClose={closeTicket}
          onSave={saveTicket}
        />
      )}
    </div>
  )
}


