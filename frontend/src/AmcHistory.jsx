import { useEffect, useState } from 'react'
import {
  CalendarDays,
  CheckCircle2,
  CircleX,
  Clock3,
  Download,
  Eye,
  FileText,
  Funnel,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  TicketPlus,
  Trash2,
} from 'lucide-react'
import { recordPageSize } from '../../shared/recordOptions.mjs'
import { categories } from '../../shared/amc.mjs'
import { useBatchedList } from './usePages.js'
import { request, useRead, useTicketSave } from './useRecords.js'
import { DeleteDialog, RowMenu } from './RecordActions.jsx'
import RecordTools, { useView } from './RecordTools.jsx'
import CustomerPages from './CustomerPages.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import AmcRegistration from './AmcRegistration.jsx'
import AmcContract from './AmcContract.jsx'
import AmcView from './AmcView.jsx'
import { amcDate } from './AmcLookup.jsx'
import './AmcHistory.css'

const icons = { Active: CheckCircle2, Upcoming: Clock3, Expired: CircleX }
const actions = [
  { key: 'view', label: 'View AMC', icon: Eye },
  { key: 'manage', label: 'Edit AMC', icon: Pencil },
  { key: 'Existing AMC', label: 'Create service ticket', icon: TicketPlus },
  { key: 'AMC Renewal', label: 'Renew AMC', icon: RefreshCw },
  { key: 'preview', label: 'Preview / Print', icon: FileText },
  { key: 'download', label: 'Export PDF', icon: Download },
  { key: 'delete', label: 'Delete AMC', icon: Trash2 },
]

function ContractRow({ row, grid, open }) {
  const Icon = icons[row.status]
  const name = row.name.trim() || 'Unnamed customer'
  const avatar = (
    <span className="row-avatar" aria-hidden="true">
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0])
        .join('')
        .toUpperCase()}
    </span>
  )
  const products = row.products.join(', ')
  function choose(mode) {
    if (mode === 'preview' || mode === 'download') {
      const pdf =
        '/api/tickets/' +
        encodeURIComponent(row.ticketId) +
        '/amc/pdf?revision=' +
        encodeURIComponent(row.revision)
      window.open(pdf + (mode === 'download' ? '&download=1' : ''), '_blank', 'noopener')
    } else open(mode, row)
  }
  return (
    <article>
      {grid ? (
        <>
          <div className="row-customer">
            {avatar}
            <div>
              <h3>{name}</h3>
              <div className="row-meta">{row.contractNo}</div>
            </div>
          </div>
          <div className="card-issue">
            <Package size={16} aria-hidden="true" />
            <span title={products}>{products}</span>
            <span className="amc-category">{row.category}</span>
          </div>
          <div className="card-details">
            <time dateTime={row.startDate}>
              <CalendarDays size={15} aria-hidden="true" />
              Start: {amcDate(row.startDate)}
            </time>
            <time dateTime={row.expiry}>
              <CalendarDays size={15} aria-hidden="true" />
              Expiry: {amcDate(row.expiry)}
            </time>
          </div>
        </>
      ) : (
        <>
          <div className="row-meta">
            <strong>{row.contractNo}</strong>
          </div>
          <div className="ticket-person">
            {avatar}
            <h3>{name}</h3>
          </div>
          <span className="ticket-issue" title={products}>
            {products}
          </span>
          <span className="amc-category">{row.category}</span>
          <time className="amc-start" dateTime={row.startDate}>
            {amcDate(row.startDate)}
          </time>
          <time className="amc-end" dateTime={row.expiry}>
            {amcDate(row.expiry)}
          </time>
        </>
      )}
      <span className="ticket-state" data-status={row.status}>
        <Icon size={15} aria-hidden="true" />
        {row.status}
      </span>
      <RowMenu
        name={'AMC ' + row.contractNo}
        menuLabel="AMC actions"
        actions={actions}
        onChoose={choose}
      />
    </article>
  )
}

function HistoryForm({ action, close, save, onRegistered }) {
  const { row, mode, ticket } = action
  const lookup = useRead('/amc-lookup', { enabled: !!row, params: { number: row?.contractNo } })
  const { data } = useRead('/ticket-number')
  if (row && !lookup.data)
    return (
      <div className="line" role="status">
        {lookup.error || 'Opening AMC…'}
        <button onClick={close}>Cancel</button>
      </div>
    )
  return (
    <AmcRegistration
      ticket={ticket}
      preview={data?.prefix && data.prefix + 'SE'}
      original={lookup.data}
      onSave={(payload, duplicate) => save('POST', null, payload, duplicate)}
      onClose={close}
      onSaved={mode === 'Existing AMC' ? close : onRegistered}
    />
  )
}

function ExtraFilters({ values, set }) {
  function props(key) {
    return { value: values[key] || '', onChange: (e) => set({ ...values, [key]: e.target.value }) }
  }
  return (
    <div id="amc-extra" className="ticket-search-filters panel">
      <label>
        Contract type
        <select {...props('kind')}>
          <option value="">All types</option>
          {['New', 'Existing', 'Renewal'].map((kind) => (
            <option key={kind}>{kind}</option>
          ))}
        </select>
      </label>
      <label>
        Category
        <select {...props('category')}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>
        Start month
        <input type="month" {...props('startMonth')} />
      </label>
      <label>
        Expiry month
        <input type="month" {...props('expiryMonth')} />
      </label>
      <button className="secondary" onClick={() => set({})}>
        Reset filters
      </button>
    </div>
  )
}

export default function AmcHistory({ onSaved }) {
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState({})
  const [extra, setExtra] = useState({})
  const [show, setShow] = useState(false)
  const [action, setAction] = useState(null)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((n) => n + 1)
  const layout = useView('amc')
  const count = Object.values(extra).filter(Boolean).length
  const term = search.trim()
  const list = useBatchedList('/amc-history', {
    enabled: true,
    params: { term, ...options, ...extra },
    size: recordPageSize,
    revision,
    delay: term ? 150 : 0,
  })
  const save = useTicketSave(() => {
    onSaved()
    if (action?.mode !== 'Existing AMC') refresh()
  })
  useEffect(() => {
    // Refresh date-based statuses when the day rolls over in India.
    let timer
    function schedule() {
      timer = setTimeout(
        () => {
          refresh()
          schedule()
        },
        86400000 - ((Date.now() + 330 * 60000) % 86400000) + 100,
      )
    }
    schedule()
    return () => clearTimeout(timer)
  }, [])
  function open(mode, row, initialRole, profile) {
    if (mode === 'view' || mode === 'delete') return setAction({ mode, row })
    if (mode === 'manage') return setAction({ mode, id: row.ticketId, initialRole, profile, edit: true })
    const date = new Date()
    date.setSeconds(0, 0)
    const [day, time] = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16)
      .split('T')
    setAction({
      mode,
      row,
      ticket: {
        date,
        day,
        time,
        requestType: 'AMC',
        amcType: mode,
        amcNumber: row?.contractNo || '',
        type: 'Company',
        priority: 'Normal',
        products: [],
        id: '',
        customer: '',
      },
    })
  }
  function close() {
    setAction(null)
  }
  const grid = layout.view === 'grid'
  return (
    <div className="tickets ticket-page ticket-register amc-history">
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>AMC History</h1>
          <DirectorySearch
            label="Search AMC history"
            placeholder="Search by AMC number, customer or product"
            compactHint="Search AMC"
            fullWidthEm={22}
            value={search}
            onChange={setSearch}
          />
          <button
            className="ticket-filter-toggle"
            aria-label="Filter contracts"
            aria-expanded={show}
            aria-controls="amc-extra"
            onClick={() => setShow(!show)}
          >
            <Funnel size={18} />
            {count > 0 && <span>{count}</span>}
          </button>
          <button className="primary" aria-haspopup="dialog" onClick={() => open('New AMC')}>
            <Plus size={18} /> New AMC
          </button>
        </div>
        {show && <ExtraFilters values={extra} set={setExtra} />}
      </section>
      {action &&
        (action.mode === 'delete' ? (
          <DeleteDialog
            kind="AMC"
            onClose={close}
            onDelete={() =>
              request('/tickets/' + encodeURIComponent(action.row.ticketId) + '/amc', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', 'X-Record-Version': action.row.revision },
                body: '{}',
              })
            }
            onDeleted={() => {
              close()
              refresh()
            }}
          >
            Remove <strong>{action.row.contractNo}</strong> for <strong>{action.row.name}</strong>{' '}
            from AMC History and contract searches? The original ticket and customer will be kept.
          </DeleteDialog>
        ) : action.mode === 'view' ? (
          <AmcView row={action.row} open={open} close={close} />
        ) : action.mode === 'manage' ? (
          <AmcContract {...action} onClose={close} onChanged={refresh} />
        ) : (
          <HistoryForm
            action={action}
            save={save}
            close={close}
            onRegistered={(result) => setAction({ mode: 'manage', ...result })}
          />
        ))}
      <section className="panel results" aria-label="AMC history" data-view={layout.view}>
        <div className="history-title">
          <h2>All contracts {list.rows && <span role="status">{list.total}</span>}</h2>
          <RecordTools
            module="amc"
            options={options}
            onChange={setOptions}
            layout={layout}
            register
          />
        </div>
        {list.error && (
          <div role="alert" className="line panel">
            {list.error}
            <button className="secondary" onClick={list.retry}>
              Retry
            </button>
          </div>
        )}
        {list.loading && (
          <p role="status" className="empty-history">
            Loading…
          </p>
        )}
        {list.rows && !list.total && (
          <p className="empty-history">
            {term || count || options.statuses?.length
              ? 'No matching contracts'
              : 'No AMC contracts yet'}
          </p>
        )}
        <div className="ticket-rows">
          {!grid && list.rows?.length > 0 && (
            <div className="ticket-columns" aria-hidden="true">
              {[
                'AMC Number',
                'Customer',
                'Product',
                'Category',
                'Start date',
                'Expiry date',
                'Status',
                'Actions',
              ].map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
          )}
          {list.rows?.map((row) => (
            <ContractRow key={row.ticketId} row={row} grid={grid} open={open} />
          ))}
        </div>
        <CustomerPages
          directory={list}
          size={list.size}
          item="contract"
          label="AMC history pages"
        />
      </section>
    </div>
  )
}
