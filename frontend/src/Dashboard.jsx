import { useRef, useState } from 'react'
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  TicketPlus,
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

const icons = {
  'New tickets': TicketPlus,
  'Pending tickets': Clock3,
  'Last month': CalendarDays,
  'Last quarter': CalendarRange,
}

function TicketOverview({ tickets, onOpenGroup, onMove }) {
  const groups = ticketGroups(tickets)
  const shortcuts = useLayoutOrder('shortcuts', Object.keys(groups))

  return (
    <section className="panel" data-layout-item="overview">
      <div className="line">
        <LayoutGrip label="Ticket overview" onMove={onMove} />
        <h2>Ticket overview</h2>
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
              <Icon size={18} aria-hidden="true" />
              {label}
              <strong>{countTickets(groups[label])}</strong>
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
          if (event.key === 'Escape') closePicker()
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

function OverallCompletion({ tickets, onMove }) {
  const [period, setPeriod] = useState(() => String(fiscalYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const custom = period === 'custom'
  const start = custom ? from : period + '-04-01'
  const end = custom ? to : Number(period) + 1 + '-03-31'
  const valid = !start || !end || start <= end
  const summary = valid ? completionSummary(tickets, start, end) : null

  return (
    <section className="panel" data-layout-item="completion">
      <div className="line">
        <LayoutGrip label="Overall completion" onMove={onMove} />
        <h2>Overall completion</h2>
        <PeriodPicker
          years={fiscalYears(tickets)}
          period={period}
          onChange={setPeriod}
        />
      </div>

      {custom && (
        <div className="completion-dates">
          <label>
            From
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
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
              <strong>{summary.percent}%</strong>
            </div>
            <span>
              {summary.total
                ? `${summary.completed} of ${summary.total} completed`
                : 'No tickets for this period'}
            </span>
          </>
        ) : (
          <p>End date must be on or after the start date.</p>
        )}
      </div>
    </section>
  )
}

export default function Dashboard({ tickets, onOpenGroup }) {
  const panels = useLayoutOrder('dashboard', ['overview', 'completion'])

  return (
    <div className="tickets">
      <h1>Dashboard</h1>
      <div className="overview">
        {panels.order.map(id => id === 'overview' ? (
          <TicketOverview
            key={id}
            tickets={tickets}
            onOpenGroup={onOpenGroup}
            onMove={panels.move}
          />
        ) : (
          <OverallCompletion key={id} tickets={tickets} onMove={panels.move} />
        ))}
      </div>
    </div>
  )
}
