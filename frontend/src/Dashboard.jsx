import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Plus,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  TicketCheck,
} from 'lucide-react'
import {
  completionSummary,
  countTickets,
  fiscalYear,
  fiscalYears,
  ticketGroups,
} from './tickets.js'
import LayoutGrip, { useLayoutOrder } from './LayoutGrip.jsx'
import './tickets.css'
import { TicketActions } from './TicketActions.jsx'
import { adapterFor } from './tc/adapter.js'
import { useDashboardDay } from './useDashboardDay.js'
import { requestLabel } from '../../shared/recordOptions.mjs'
import './Dashboard.css'

const icons = {
  'Completed tickets': TicketCheck,
  'Pending tickets': Clock3,
  'Last month': CalendarDays,
  'Last quarter': CalendarRange,
}

function TicketOverview({ tickets, onOpenGroup, onMove }) {
  const groups = ticketGroups(tickets)
  const shortcuts = useLayoutOrder('shortcuts', Object.keys(groups))

  return (
    <section className="dash-counts" data-layout-item="overview">
      <div className="dash-handle">
        <LayoutGrip label="Ticket overview" onMove={onMove} />
        <h2 className="dash-sr">Ticket overview</h2>
      </div>
      {shortcuts.order.map(label => {
        const Icon = icons[label]
        return (
          <div key={label} className="metric-row" data-layout-item={label}>
            <LayoutGrip label={label} onMove={shortcuts.move} />
            <button
              type="button"
              className="metric"
              onClick={() => onOpenGroup(label)}
            >
              <Icon size={40} aria-hidden="true" />
              <span>{label}<strong>{countTickets(groups[label])}</strong></span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </section>
  )
}

function PeriodPicker({ years, period, onChange }) {
  const picker = useRef(null)
  const options = years.map((year) => ({
    value: String(year),
    label: 'FY ' + year + '\u2013' + (year + 1),
  }))
  options.push({ value: 'custom', label: 'Custom range' })
  const selected = options.find((option) => option.value === period)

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
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(({ value, label }) => (
          <option
            key={value}
            value={value}
          >
            {label}
          </option>
        ))}
      </select>
      <details
        className="mobile-period"
        ref={picker}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault()
            closePicker()
            return
          }
          if (event.altKey || event.ctrlKey || event.metaKey) return
          const menu = event.currentTarget
          const items = [...menu.querySelectorAll('button')]
          const index = items.indexOf(event.target)
          const next = {
            ArrowDown: (index + 1) % items.length,
            ArrowUp: index <= 0 ? items.length - 1 : index - 1,
            Home: 0,
            End: items.length - 1,
          }[event.key]
          if (next === undefined) return
          event.preventDefault()
          menu.open = true
          items[next].focus()
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            event.currentTarget.open = false
          }
        }}
      >
        <summary>
          <CalendarRange
            size={17}
            aria-hidden="true"
          />
          {selected.label}
          <ChevronDown
            size={17}
            aria-hidden="true"
          />
        </summary>
        <div
          role="group"
          aria-label="Overall completion period"
        >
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
              {value === period && (
                <Check
                  size={15}
                  aria-hidden="true"
                />
              )}
            </button>
          ))}
        </div>
      </details>
    </>
  )
}

function OverallCompletion({ tickets, onMove, completion, setCompletion }) {
  // Follow the current FY only until staff choose a period of their own.
  const { selection, from = '', to = '' } = completion
  const period = selection ?? String(fiscalYear())
  const years = fiscalYears(tickets)
  if (period !== 'custom' && !years.includes(Number(period))) years.push(Number(period))
  const custom = period === 'custom'
  const start = custom ? from : period + '-04-01'
  const end = custom ? to : Number(period) + 1 + '-03-31'
  const valid = !start || !end || start <= end
  const summary = valid ? completionSummary(tickets, start, end) : null

  return (
    <section className="panel dash-progress">
      <div className="line">
        <LayoutGrip label="Overall completion" onMove={onMove} />
        <h2>Overall completion</h2>
        <PeriodPicker
          years={years}
          period={period}
          onChange={selection => setCompletion({ ...completion, selection })}
        />
      </div>

      {custom && (
        <div className="completion-dates">
          <label>
            From
            <input
              type="date"
              value={from}
              onChange={(event) => setCompletion({ ...completion, from: event.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={to}
              onChange={(event) => setCompletion({ ...completion, to: event.target.value })}
            />
          </label>
        </div>
      )}

      <div
        className="completion"
        aria-live="polite"
      >
        {summary ? (
          <>
            <div
              className="ring"
              style={{ '--progress': summary.percent + '%' }}
            >
              <strong>{summary.percent}%<small>Completed</small></strong>
            </div>
            <dl>
              <div><dt>Total tickets</dt><dd>{summary.total}</dd></div>
              <div><dt>Completed</dt><dd>{summary.completed}</dd></div>
              <div><dt>Open tickets</dt><dd>{summary.total - summary.completed}</dd></div>
            </dl>
          </>
        ) : (
          <p>End date must be on or after the start date.</p>
        )}
      </div>
    </section>
  )
}

function ScheduleItems({ policy, revoke }) {
  const [items, setItems] = useState()
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const rows = await adapterFor(policy, revoke, controller.signal).getToday()
        if (!controller.signal.aborted) setItems(rows)
      } catch {
        if (!controller.signal.aborted) setItems(null)
      }
    }, 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [policy, revoke])

  if (items === undefined) return <p role="status">Loading schedule…</p>
  if (!items) return <p role="alert">Could not load today’s schedule.</p>
  if (!items.length) return <p>No open tasks scheduled for today.</p>
  return items.map(({ id, title, list, start }) => (
    <a key={id} className="dash-task" href={'#tasks/' + id}>
      <small>{start === null ? 'All day' :
        new Date(2000, 0, 1, 0, start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</small>
      <span title={title}>{title}<small>{list || 'Tasks'}</small></span>
      <ChevronRight size={14} />
    </a>
  ))
}

function Schedule({ policy, revoke, day }) {
  return (
    <section className="panel dash-schedule">
      <div className="line">
        <h2>Today’s schedule</h2>
        {policy && <a href="#calendar">View calendar <ArrowRight size={15} /></a>}
      </div>
      {policy ? <ScheduleItems key={policy.binding + ':' + day} policy={policy} revoke={revoke} />
        : <p>{policy === undefined ? 'Loading schedule…' : 'Calendar unavailable.'}</p>}
    </section>
  )
}

function RecentTickets({ rows, onOpenGroup }) {
  function view(ticket) {
    onOpenGroup('', { mode: 'view', ticket })
  }
  return (
    <section className="panel dash-recent">
      <div className="line">
        <h2>Recent tickets</h2>
        <button onClick={() => onOpenGroup('')}>View all tickets <ArrowRight size={15} /></button>
      </div>
      {!rows?.length ? <p>{rows ? 'No tickets yet.' : 'Recent tickets unavailable.'}</p> : (
        <table aria-label="Recent tickets">
          <thead><tr>
            <th>Ticket Number</th><th>Customer</th><th>Request</th><th>Priority</th><th>Status</th>
            <th><span className="dash-sr">Actions</span></th>
          </tr></thead>
          <tbody>
            {rows.map(row => {
              const ticket = { ...row, date: new Date(row.date) }
              const issue = ticket.issue || requestLabel(ticket.requestType)
              return (
                <tr key={ticket.id}>
                  <td><button onClick={() => view(ticket)} title={ticket.id}>
                    {String(ticket.id).startsWith('#') ? ticket.id : '#' + ticket.id}
                  </button></td>
                  <td title={ticket.name}>{ticket.name || 'Unnamed customer'}</td>
                  <td title={issue}>{issue}</td>
                  <td>{ticket.priority || '—'}</td>
                  <td><span data-state={ticket.status}>{ticket.status}</span></td>
                  <td><TicketActions ticket={ticket} onViewTickets={view}
                    onAction={action => onOpenGroup('', action)} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}

export default function Dashboard({ tickets, recent, onOpenGroup, policy, revoke, completion, setCompletion }) {
  const panels = useLayoutOrder('dashboard', ['overview', 'completion'])
  const [scheduleDay, setScheduleDay] = useState('')
  useDashboardDay(Boolean(policy), policy?.zone, setScheduleDay)

  return (
    <div className="tickets dashboard-home">
      <div className="line dash-title">
        <div>
          <h1>Dashboard</h1>
          <p>{new Date().toLocaleDateString('en-GB', { dateStyle: 'full', timeZone: policy?.zone })}</p>
        </div>
        <a href="#new-ticket"><Plus size={17} /> New Ticket</a>
      </div>
      <div className="overview">
        {panels.order.map(id => id === 'overview' ? (
          <TicketOverview
            key={id}
            tickets={tickets}
            onOpenGroup={onOpenGroup}
            onMove={panels.move}
          />
        ) : (
          <div key={id} className="dash-middle" data-layout-item="completion">
            <OverallCompletion tickets={tickets} onMove={panels.move}
              completion={completion} setCompletion={setCompletion} />
            <Schedule day={scheduleDay} policy={policy} revoke={revoke} />
          </div>
        ))}
      </div>
      <RecentTickets rows={recent} onOpenGroup={onOpenGroup} />
    </div>
  )
}
