import OptionPopup from './OptionPopup.jsx'
import { useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Building2,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { customerKey, requestTypeLabel, serviceSubtypes, ticketGroupFilter } from './tickets.js'
import { departmentOptions, requestTypes, serviceCallTypes, ticketSearchFilters } from '../../shared/recordOptions.mjs'
import { phoneDigits } from './customers.js'
import { useRead } from './useRecords.js'
import { useRecordPage } from './usePages.js'
import DirectorySearch from './DirectorySearch.jsx'
import { Filters, useView } from './RecordTools.jsx'
import './CustomerMatches.css'
import './tickets.css'
import { DeleteTicket } from './TicketActions.jsx'
import NewTicket from './NewTicket.jsx'
import TicketList from './TicketList.jsx'
import TicketHistory from './TicketHistory.jsx'
import TicketDetail from './TicketDetail.jsx'
import ServiceReport from './ServiceReport.jsx'

const historyFilters = {
  ...ticketSearchFilters,
  requestTypes: ['Service', 'Product sales', 'Project'],
}

const serviceFilters = {
  priorities: historyFilters.priorities,
  requestTypes: historyFilters.requestTypes,
  serviceTypes: serviceSubtypes.map(item => item.label),
  approvals: historyFilters.approvals,
}

// The API still filters by the individual stored request types.
function historyParams({ serviceTypes, ...options }) {
  if (!options.requestTypes?.includes('Service')) return options
  const services = serviceSubtypes
    .filter(item => !serviceTypes?.length || serviceTypes.includes(item.label))
    .map(item => item.value)
  return {
    ...options,
    requestTypes: options.requestTypes.flatMap(type => type === 'Service' ? services : [type]),
  }
}

const searchFilters = [
  { key: 'department', label: 'Department', all: 'All departments' },
  { key: 'requestType', label: 'Request type', all: 'All request types' },
]

function buildFilters(tickets) {
  return searchFilters.map(({ key, label, all }) => {
    const values = tickets.map(ticket => ticket[key]).filter(Boolean)
    const defaults = key === 'department' ? departmentOptions : [...requestTypes, ...serviceCallTypes]
    const choices = new Set([...defaults, ...values.sort((a, b) => a.localeCompare(b))])
    const options = [...choices].map(value => ({
      value,
      label: key === 'requestType' ? requestTypeLabel(value) : value,
    }))
    return { key, label, options: [{ value: '', label: all }, ...options] }
  })
}

function TicketFilters({ filters, query, onFilter }) {
  return filters.map(({ key, label, options }) => (
    <OptionPopup
      key={key}
      name={key}
      label={label}
      value={query?.[key] ?? ''}
      options={options}
      onChange={value => onFilter(key, value)}
    />
  ))
}

export default function ServiceTickets({
  initialGroup,
  active,
  creating,
  revision,
  save,
}) {
  const [action, setAction] = useState(null)
  const editing = action?.mode === 'edit' ? action.ticket : null
  const [historyCustomer, setHistoryCustomer] = useState(null)
  const [showName, setShowName] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [filter, setFilter] = useState(initialGroup)
  const [options, setOptions] = useState({})
  const layout = useView('tickets')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(null)
  const form = useRef(null)
  const term = search.trim().toLowerCase()
  const mobile = query?.mobile ?? ''
  const choices = useRead('/tickets?view=filters', { enabled: active && expanded, revision })
  const filters = useMemo(() => buildFilters(choices.data ?? []), [choices.data])
  const params = { term, ...query, ...ticketGroupFilter(filter), ...historyParams(options) }
  const list = useRecordPage('/tickets/search', {
    enabled: active,
    revision,
    params,
    delay: term || mobile ? 110 : 0,
  })

  function changeFilters(next) {
    setOptions(next.requestTypes?.includes('Service') ? next : { ...next, serviceTypes: undefined })
  }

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
    setOptions({ sort: options.sort })
    setSearch('')
    resetSearchFields()
    setFilter('')
  }

  function closeTicket(navigating = false) {
    setAction(null)
    if (creating && !navigating) window.location.hash = 'tickets'
  }

  function updateTicket(id, changes, version) {
    return save('PATCH', id, changes, undefined, version)
  }

  async function deleteTicket() {
    if (!await save('DELETE', action.ticket.id, {}, undefined, action.ticket.editVersion)) return
    setAction(null)
    setHistoryCustomer(null)
  }

  async function saveTicket(data, duplicate, original) {
    if (original) {
      const sameCustomer = original.name === data.name
        && original.customer?.trim() === data.customer.trim()
      const saved = await save('PUT', original.id, {
        ...data,
        historyKey: sameCustomer ? customerKey(original) : undefined,
      }, duplicate, original.editVersion)
      if (!saved) return
      setHistoryCustomer(null)
      return true
    }

    const ticket = {
      ...data,
      status: 'New',
    }

    if (!await save('POST', null, ticket, duplicate)) return
    afterCreate()
    return true
  }

  function afterCreate() {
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

  return (
    <div className="tickets">
      <div className="line">
        <h1>Ticket</h1>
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
        <div className="line ticket-search-bar">
          <DirectorySearch
            label="Search tickets"
            value={search}
            onChange={setSearch}
          />
          <div className="record-tools">
            <Filters
              groups={options.requestTypes?.includes('Service') ? serviceFilters : historyFilters}
              options={options}
              onChange={changeFilters}
            />
          </div>
          <button
            type="button"
            className="primary search-toggle"
            aria-expanded={expanded}
            aria-controls="ticket-search"
            onClick={() => {
              setExpanded(!expanded)
              resetSearchFields()
            }}
          >
            <SlidersHorizontal size={17} aria-hidden="true" />
            Advanced search
            <ChevronDown size={16} aria-hidden="true" />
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
                placeholder="Search tickets"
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
                Customer name
                <input name="name" autoFocus />
              </label>
            )}
            {choices.error && <button type="button" onClick={choices.retry}>Retry</button>}
            <TicketFilters filters={filters} query={query} onFilter={applySearch} />
            <div className="actions">
              <button className="primary" type="submit">
                Search Tickets
              </button>
              <button type="button" onClick={clearSearch}>Clear</button>
            </div>
          </form>
        </div>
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
          onApproved={list.retry}
          onReport={ticket => setAction({ mode: 'report', ticket })}
          onClose={() => setHistoryCustomer(null)}
        />
      )}
      {active && action?.mode === 'report' && (
        <ServiceReport
          key={action.ticket.id}
          ticket={action.ticket}
          onServiceTypeChange={serviceCallTypes.includes(query?.requestType) ? list.refresh : undefined}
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
      {active && (creating || editing) && (
        <TicketDetail key={editing?.id} ticket={editing} onCancel={closeTicket}>
          {(detail) => (
            <NewTicket
              editing={detail}
              onClose={closeTicket}
              onApproved={list.retry}
              onCreated={() => {
                afterCreate()
                list.retry()
              }}
              onSave={(data, duplicate) => saveTicket(data, duplicate, detail)}
            />
          )}
        </TicketDetail>
      )}
    </div>
  )
}
