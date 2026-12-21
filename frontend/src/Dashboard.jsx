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
import './tickets.css'

const icons = [TicketPlus, Clock3, CalendarDays, CalendarRange]

function TicketOverview({ tickets, onOpenGroup }) {
  return (
    <section className="panel">
      <h2>Ticket overview</h2>
      {Object.entries(ticketGroups(tickets)).map(([label, group], index) => {
        const Icon = icons[index]
        return (
          <button
            key={label}
            type="button"
            className="metric"
            onClick={() => onOpenGroup(label)}
          >
            <Icon
              size={18}
              aria-hidden="true"
            />
            {label}
            <strong>{countTickets(group)}</strong>
            <ChevronRight
              size={16}
              aria-hidden="true"
            />
          </button>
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

function OverallCompletion({ tickets }) {
  const [period, setPeriod] = useState(() => String(fiscalYear()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const custom = period === 'custom'
  const start = custom ? from : period + '-04-01'
  const end = custom ? to : Number(period) + 1 + '-03-31'
  const valid = !start || !end || start <= end
  const summary = valid ? completionSummary(tickets, start, end) : null

  return (
    <section className="panel">
      <div className="line">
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
  return (
    <div className="tickets">
      <h1>Dashboard</h1>
      <div className="overview">
        <TicketOverview
          tickets={tickets}
          onOpenGroup={onOpenGroup}
        />
        <OverallCompletion tickets={tickets} />
      </div>
    </div>
  )
}
