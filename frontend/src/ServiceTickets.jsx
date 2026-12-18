import ChoicePicker from './ChoicePicker'
import { useRef, useState } from 'react'
import {
  ChevronDown,
  Building2,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { customerKey, ticketGroups } from './tickets.js'
import { matchesMobile, phoneDigits } from './customers.js'
import CustomerMatches from './CustomerMatches.jsx'
import './tickets.css'
import { DeleteTicket } from './TicketActions.jsx'
import NewTicket from './NewTicket.jsx'
import TicketList from './TicketList.jsx'
import TicketHistory from './TicketHistory.jsx'
import ServiceReport from './ServiceReport.jsx'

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

export default function ServiceTickets({
  initialGroup,
  active,
  creating,
  tickets,
  save,
}) {
  const [action, setAction] = useState(null)
  const editing = action?.mode === 'edit' ? action.ticket : null
  const selectedCustomer = action?.mode === 'create' ? action.customer : null
  const [historyCustomer, setHistoryCustomer] = useState(null)
  const [showName, setShowName] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [filter, setFilter] = useState(initialGroup)
  const [query, setQuery] = useState(null)
  const form = useRef(null)

  function toggleName() {
    if (showName && query?.name) {
      setQuery({ ...query, name: '' })
    }
    setShowName(!showName)
  }

  function resetSearchFields() {
    setShowName(false)
    setQuery(null)
    form.current?.reset()
  }

  function clearSearch() {
    resetSearchFields()
    setFilter('')
  }

  function closeTicket() {
    setAction(null)
    if (creating) window.location.hash = 'tickets'
  }

  function updateTicket(id, changes) {
    return save('PATCH', id, changes)
  }

  async function deleteTicket() {
    if (!await save('DELETE', action.ticket.id)) return
    setAction(null)
    setHistoryCustomer(null)
  }

  async function saveTicket(data) {
    if (editing) {
      const sameCustomer = editing.name === data.name
        && editing.customer?.trim() === data.customer.trim()
      const saved = await save('PUT', editing.id, {
        ...data,
        historyKey: sameCustomer ? customerKey(editing) : undefined,
      })
      if (!saved) return
      setHistoryCustomer(null)
      closeTicket()
      return
    }

    const ticket = {
      ...data,
      status: 'New',
    }

    if (!await save('POST', null, ticket)) return
    closeTicket()
    clearSearch()
    setExpanded(false)
  }

  function applySearch(key, value) {
    if (!form.current.reportValidity()) return
    const fields = Object.fromEntries(new FormData(form.current))
    if (key) fields[key] = value
    setQuery({
      ...fields,
      name: fields.name?.trim().toLowerCase() ?? '',
      mobile: phoneDigits(fields.mobile),
    })
  }

  const matches = query === null ? tickets : tickets.filter(ticket => {
    if (query.mobile && !matchesMobile(ticket.mobile, query.mobile)) {
      return false
    }
    if (!ticket.name.toLowerCase().includes(query.name)) {
      return false
    }
    return searchFilters.every(({ key }) => !query[key] || ticket[key] === query[key])
  })
  const rows = filter ? ticketGroups(matches)[filter] : matches

  return (
    <div className="tickets">
      <div className="line">
        <h1>New Ticket</h1>
        {filter && (
          <button
            type="button"
            className="secondary group-filter"
            aria-label={`Clear filter: ${filter}`}
            onClick={() => setFilter('')}
          >
            {filter}
            <X
              size={16}
              aria-hidden="true"
            />
          </button>
        )}
      </div>
      <section className="panel search-panel">
        <div className="line">
          <button
            className="primary search-toggle"
            aria-expanded={expanded}
            aria-controls="ticket-search"
            onClick={() => {
              setExpanded(!expanded)
              resetSearchFields()
              if (!expanded) {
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
            <button
              type="button"
              className="name-toggle"
              aria-expanded={showName}
              aria-controls="name-search"
              onClick={toggleName}
            >
              <Building2 size={16} aria-hidden="true" />
              {showName ? 'Remove name filter' : 'Search by name'}
            </button>
          </div>
          <form
            key={String(expanded)}
            ref={form}
            onSubmit={event => {
              event.preventDefault()
              applySearch()
            }}
          >
            <label>
              Mobile number
              <input
                name="mobile"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                autoFocus={expanded}
                placeholder="Search customers"
                onChange={(event) => {
                  const mobile = phoneDigits(event.target.value)
                  setQuery(previous => ({ name: '', ...previous, mobile }))
                }}
                pattern=".*[0-9].*"
                title="Enter at least one digit"
              />
            </label>
            {showName && (
              <label id="name-search">
                Company name
                <input name="name" autoFocus />
              </label>
            )}
            <TicketFilters tickets={tickets} query={query} onFilter={applySearch} />
            <div className="actions">
              <button className="primary" type="submit">
                Search Customer
              </button>
              <button type="button" onClick={clearSearch}>Clear</button>
            </div>
          </form>
          {active && expanded && query?.mobile && (
            <CustomerMatches
              digits={query.mobile}
              name={query.name}
              onSelect={customer => setAction({ mode: 'create', customer })}
            />
          )}
        </div>
      </section>
      <TicketList
        rows={rows}
        filterKey={JSON.stringify([filter, query])}
        onViewTickets={setHistoryCustomer}
        onAction={setAction}
      />
      {active && historyCustomer && (
        <TicketHistory
          customer={historyCustomer}
          tickets={tickets}
          onStatusChange={updateTicket}
          onReport={ticket => setAction({ mode: 'report', ticket })}
          onClose={() => setHistoryCustomer(null)}
        />
      )}
      {active && action?.mode === 'report' && (
        <ServiceReport
          key={action.ticket.id}
          ticket={action.ticket}
          onClose={() => setAction(null)}
        />
      )}
      {active && action?.mode === 'delete' && (
        <DeleteTicket
          ticket={action.ticket}
          onCancel={() => setAction(null)}
          onConfirm={deleteTicket}
        />
      )}
      {active && (creating || selectedCustomer || editing) && (
        <NewTicket
          tickets={tickets}
          editing={editing}
          initialCustomer={selectedCustomer}
          onClose={closeTicket}
          onSave={saveTicket}
        />
      )}
    </div>
  )
}


