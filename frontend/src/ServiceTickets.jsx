import Quotation from './Quotation.jsx'
import { useState } from 'react'
import { Funnel, Plus, X } from 'lucide-react'
import { customerKey, ticketPeriodFilter } from './tickets.js'
import { serviceRequests, ticketRequests } from '../../shared/recordOptions.mjs'
import useTicketList from './useTicketList.js'
import DirectorySearch from './DirectorySearch.jsx'
import { useView } from './RecordTools.jsx'
import './tickets.css'
import { DeleteTicket } from './TicketActions.jsx'
import NewTicket from './NewTicket.jsx'
import TicketList from './TicketList.jsx'
import TicketSearchFilters from './TicketSearchFilters.jsx'
import TicketHistory from './TicketHistory.jsx'
import TicketDetail from './TicketDetail.jsx'
import ServiceReport from './ServiceReport.jsx'

const types = [
  { value: '', label: 'All request types' },
  ...ticketRequests.map(value => ({ value, label: value })),
]

export default function ServiceTickets({
  initialGroup,
  initialAction = null,
  active,
  creating,
  revision,
  save,
}) {
  const [action, setAction] = useState(initialAction?.mode === 'view' ? null : initialAction)
  const editing = action?.mode === 'edit' ? action.ticket : null
  const [historyCustomer, setHistoryCustomer] = useState(initialAction?.mode === 'view' ? initialAction.ticket : null)
  const [showFilters, setShowFilters] = useState(false)
  const [period, setPeriod] = useState('')
  const [requestType, setRequestType] = useState('')
  const [filter, setFilter] = useState(initialGroup)
  const [options, setOptions] = useState({})
  const layout = useView('tickets')
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const requestFilter = requestType === 'Service'
    ? { requestTypes: serviceRequests }
    : { requestType: requestType === 'Sales' ? 'Product sales' : requestType }
  const priorities = options.priorities ?? []
  const filterCount = [priorities.length, period, requestType].filter(Boolean).length
  const params = { term, ...requestFilter, ...ticketPeriodFilter(filter, period), ...options }
  const list = useTicketList({
    paused: Boolean(historyCustomer || action || creating),
    enabled: active,
    revision,
    params,
    delay: term ? 110 : 0,
  })

  function resetFilters() {
    setPeriod('')
    setRequestType('')
    setOptions({ ...options, priorities: [] })
  }

  function clearSearch() {
    setPeriod('')
    setRequestType('')
    setOptions({ sort: options.sort })
    setSearch('')
    setFilter('')
  }

  function closeTicket() {
    setAction(null)
    if (creating) window.location.hash = 'tickets'
  }

  function updateTicket(id, changes) {
    return save('PATCH', id, changes)
  }

  async function deleteTicket(ticket, confirmation) {
    if (!await save('DELETE', ticket.id, { editVersion: ticket.editVersion, ...confirmation })) {
      throw new Error('Another change is being saved. Please try again.')
    }
    setAction(null)
    setHistoryCustomer(null)
  }

  async function saveTicket(data, duplicate) {
    if (editing) {
      const sameCustomer = editing.name === data.name
        && editing.customer?.trim() === data.customer.trim()
      const saved = await save('PUT', editing.id, {
        ...data,
        historyKey: sameCustomer ? customerKey(editing) : undefined,
      }, duplicate)
      if (!saved) return
      setHistoryCustomer(null)
      return true
    }

    const created = await save('POST', null, data, duplicate)
    if (!created) return
    clearSearch()
    setShowFilters(false)
    return created
  }

  return (
    <div className="tickets ticket-page ticket-register" data-active={active}>
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>Ticket History</h1>
          <DirectorySearch
            label="Search ticket history"
            placeholder="Search ticket history"
            value={search}
            onChange={setSearch}
          />
          <button
            type="button"
            className="ticket-filter-toggle"
            aria-label="Filter tickets"
            title="Filter tickets"
            aria-controls="ticket-search-filters"
            aria-expanded={showFilters}
            onClick={() => setShowFilters(!showFilters)}
          >
            <Funnel size={18} aria-hidden="true" />
            {filterCount > 0 && <span>{filterCount}</span>}
          </button>
          <button
            type="button"
            className="primary"
            aria-haspopup="dialog"
            onClick={() => {
              window.location.hash = 'new-ticket'
            }}
          >
            <Plus size={18} aria-hidden="true" /> New Ticket
          </button>
        </div>
        {showFilters && (
          <TicketSearchFilters
            priorities={priorities}
            requestType={requestType}
            types={types}
            period={period}
            onPeriod={setPeriod}
            onPriorities={priorities => setOptions({ ...options, priorities })}
            onRequestType={setRequestType}
            onReset={resetFilters}
          />
        )}
        {filter && (
          <button
            type="button"
            className="secondary group-filter"
            aria-label={`Clear filter: ${filter}`}
            onClick={() => setFilter('')}
          >
            {filter}
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </section>
      <TicketList
        tools={{ module: 'tickets', options, onChange: setOptions, layout }}
        list={list}
        onViewTickets={setHistoryCustomer}
        onAction={setAction}
      />
      {active && historyCustomer && (
        <TicketHistory
          customer={historyCustomer}
          onStatusChange={updateTicket}
          onQuote={(ticket, onSaved) => setAction({ mode: 'quote', ticket, onSaved })}
          onReport={(ticket, onReportClose) => setAction({ mode: 'report', ticket, onReportClose })}
          onClose={() => {
            setHistoryCustomer(null)
            list.refresh()
          }}
        />
      )}
      {active && action?.mode === 'quote' && (
        <Quotation active ticket={action.ticket} onClose={number => {
          if (number) action.onSaved?.()
          setAction(null)
        }} />
      )}
      {active && action?.mode === 'report' && (
        <ServiceReport
          key={action.ticket.id}
          ticket={action.ticket}
          onClose={() => {
            action.onReportClose?.()
            setAction(null)
          }}
        />
      )}
      {active && action?.mode === 'delete' && (
        <TicketDetail ticket={action.ticket} onCancel={() => setAction(null)}>
          {ticket => <DeleteTicket
            ticket={ticket}
            onCancel={() => setAction(null)}
            onConfirm={confirmation => deleteTicket(ticket, confirmation)}
          />}
        </TicketDetail>
      )}
      {active && (creating || editing) && (
        <TicketDetail key={editing?.id} ticket={editing} onCancel={closeTicket}>
          {(detail) => (
            <NewTicket
              editing={detail}
              onClose={closeTicket}
              onSave={saveTicket}
            />
          )}
        </TicketDetail>
      )}
    </div>
  )
}
