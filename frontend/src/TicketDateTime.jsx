import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import './TicketDateTime.css'

const mobile = window.matchMedia('(max-width: 1024px), (pointer: coarse) and (max-width: 1366px)')
const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

function subscribe(listener) {
  mobile.addEventListener('change', listener)
  return () => mobile.removeEventListener('change', listener)
}

function pad(number) {
  return String(number).padStart(2, '0')
}

function dateKey(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

export function MobileDate({ day, onChange }) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => new Date())
  const trigger = useRef(null)
  const calendar = useRef(null)
  const selected = day ? new Date(day + 'T12:00') : new Date()
  const year = month.getFullYear()
  const index = month.getMonth()

  useEffect(() => {
    if (open) calendar.current.scrollIntoView({ block: 'nearest' })
  }, [open, month])

  function selectDate(date) {
    onChange(dateKey(date))
    setOpen(false)
    trigger.current.focus()
  }

  function toggle() {
    setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1))
    setOpen(!open)
  }

  return (
    <fieldset className="ticket-day" onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        trigger.current.focus()
      }
    }}>
      <legend>Date</legend>
      <input type="hidden" name="day" value={day} />
      <button
        type="button"
        className="day-trigger"
        aria-expanded={open}
        ref={trigger}
        onClick={toggle}
      >
        {selected.toLocaleDateString('en-IN', { dateStyle: 'medium' })}
        <CalendarDays size={17} />
      </button>
      {open && (
        <div className="date-grid" ref={calendar}>
          <div className="month-controls">
            <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(year, index - 1, 1))}>
              <ChevronLeft size={18} />
            </button>
            <strong aria-live="polite">
              {month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
            </strong>
            <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(year, index + 1, 1))}>
              <ChevronRight size={18} />
            </button>
          </div>
          {weekdays.map(label => <span key={label}>{label}</span>)}
          {Array.from({ length: new Date(year, index + 1, 0).getDate() }, (_, offset) => {
            const date = new Date(year, index, offset + 1)
            return (
              <button
                type="button"
                key={offset}
                style={offset === 0 ? { gridColumnStart: month.getDay() + 1 } : undefined}
                aria-label={date.toLocaleDateString('en-IN', { dateStyle: 'long' })}
                aria-pressed={day === dateKey(date)}
                onClick={() => selectDate(date)}
              >
                {offset + 1}
              </button>
            )
          })}
          <button type="button" className="today" onClick={() => selectDate(new Date())}>
            Today
          </button>
        </div>
      )}
    </fieldset>
  )
}

export function MobileTime({ time, initialTime, onChange, required = false }) {
  const [hours, minutes] = time.split(':')
  const [initialHour, initialMinute] = initialTime.split(':')
  const [hour, setHour] = useState(() => pad(Number(hours) % 12 || 12))
  const [minute, setMinute] = useState(minutes ?? '')
  const [period, setPeriod] = useState(Number(hours) >= 12 ? 'PM' : 'AM')

  function update(h, m, meridiem) {
    setHour(h)
    setMinute(m)
    setPeriod(meridiem)
    const hour12 = h ? Number(h) : Number(initialHour) % 12 || 12
    const minuteValue = m || initialMinute
    if (hour12 >= 1 && hour12 <= 12 && Number(minuteValue) < 60) {
      const hour24 = hour12 % 12 + (meridiem === 'PM' ? 12 : 0)
      onChange(pad(hour24) + ':' + pad(minuteValue))
    } else {
      onChange('')
    }
  }

  return (
    <fieldset className="ticket-time">
      <legend>Time</legend>
      <input type="hidden" name="time" value={time} />
      <div className="time-controls">
        <input
          aria-label="Hour"
          required={required}
          inputMode="numeric"
          pattern="0?[1-9]|1[0-2]"
          title="Enter an hour from 1 to 12"
          maxLength={2}
          value={hour}
          onFocus={event => event.target.select()}
          onChange={event => update(event.target.value, minute, period)}
        />
        <span>:</span>
        <input
          aria-label="Minute"
          required={required}
          inputMode="numeric"
          pattern="[0-5]?[0-9]"
          title="Enter minutes from 00 to 59"
          maxLength={2}
          value={minute}
          onFocus={event => event.target.select()}
          onBlur={() => minute && setMinute(pad(minute))}
          onChange={event => update(hour, event.target.value, period)}
        />
        {['AM', 'PM'].map(value => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => update(hour, minute, value)}
          >
            {value}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export default function TicketDateTime({ date, time, splitTime = false }) {
  const compact = useSyncExternalStore(subscribe, () => mobile.matches)
  const [day, setDay] = useState(date)
  const [clock, setClock] = useState(time)

  if (compact || splitTime) {
    return (
      <>
        <MobileDate day={day || date} onChange={setDay} />
        <MobileTime time={clock || time} initialTime={time} onChange={setClock} />
      </>
    )
  }

  return (
    <>
      <label>
        Date
        <input name="day" type="date" value={day} onChange={event => setDay(event.target.value)} />
      </label>
      <label>
        Time
        <input name="time" type="time" value={clock} onChange={event => setClock(event.target.value)} />
      </label>
    </>
  )
}
