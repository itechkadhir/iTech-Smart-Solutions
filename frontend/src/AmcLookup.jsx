import { productDescription } from '../../shared/recordOptions.mjs'
import { useState } from 'react'
import {
  CalendarDays,
  CircleCheck,
  ClipboardList,
  FileText,
  MessageSquare,
  Package,
  Search,
} from 'lucide-react'
import { request } from './useRecords.js'

function shift(value, days) {
  const date = new Date(value)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export function nextPeriod(expiry) {
  const start = shift(expiry, 1)
  const anniversary = new Date(start)
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1)
  return { start, expiry: shift(anniversary, -1) }
}
export const amcDate = (value) =>
  value
    ? new Date(value + 'T12:00').toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : ''
function Readout({ label, value }) {
  return (
    <label>
      {label}
      <input readOnly value={value ?? ''} />
    </label>
  )
}

export function AmcLookup({ initial, customer, renewal, source, onResult, children }) {
  const [number, setNumber] = useState(initial || '')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
  const status =
    source && (today < source.start ? 'Upcoming' : today > source.expiry ? 'Expired' : 'Active')
  async function find() {
    if (loading || !number.trim()) return
    setLoading(true)
    setError('')
    try {
      const result = await request('/amc-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number, customer }),
      })
      setNumber(result.number)
      onResult(result)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  return (
    <section className="ticket-section amc-three">
      <h3 className="full">
        {renewal ? (
          <>
            <ClipboardList />
            Previous AMC
          </>
        ) : (
          <>
            <Search />
            AMC lookup
          </>
        )}
      </h3>
      <div className="full amc-find">
        <label>
          {renewal ? 'Previous AMC number' : 'AMC number'}
          <span>
            <Search size={18} />
            <input
              type="search"
              placeholder="Enter AMC number"
              maxLength={100}
              value={number}
              disabled={loading}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  find()
                }
              }}
              onChange={(e) => {
                setNumber(e.target.value)
                setError('')
                if (source) onResult(null)
              }}
            />
          </span>
        </label>
        <button
          type="button"
          className="secondary"
          disabled={loading || !number.trim()}
          onClick={find}
        >
          {loading ? 'Searching…' : 'Find AMC'}
        </button>
        {!renewal && status && (
          <strong role="status">
            {status === 'Active' && <CircleCheck size={17} />}
            {status}
          </strong>
        )}
      </div>
      {error && (
        <div className="full" role="alert">
          {error}
        </div>
      )}
      {renewal ? (
        <>
          <Readout label="Previous start date" value={amcDate(source?.start)} />
          <Readout label="Previous expiry date" value={amcDate(source?.expiry)} />
          <Readout label="Category" value={source?.category} />
        </>
      ) : (
        children
      )}
    </section>
  )
}

export function ExistingFields({ source, ticket }) {
  const [selection, setSelection] = useState(null)
  const selected = source && selection?.source === source ? selection.index : 0
  const item = source?.items[selected]
  const [day, setDay] = useState(ticket.promisedDay || '')
  const [time, setTime] = useState(ticket.promisedTime || '')
  const pdf =
    source &&
    '/api/tickets/' +
      encodeURIComponent(source.ticketId) +
      '/amc/pdf?revision=' +
      encodeURIComponent(source.revision)
  return (
    <>
      <section className="ticket-section amc-three">
        <h3 className="full">
          <CalendarDays />
          Contract details
          <button
            className="secondary"
            type="button"
            disabled={!source}
            onClick={() => window.open(pdf, '_blank', 'noopener')}
          >
            <FileText />
            View AMC PDF
          </button>
        </h3>
        <Readout label="Category" value={source?.category} />
        <Readout label="Start date" value={amcDate(source?.start)} />
        <Readout label="Expiry date" value={amcDate(source?.expiry)} />
        <div className="full amc-three amc-summary">
          <div>
            Preventive maintenance visits<strong>{source?.visits ?? '—'}</strong>
          </div>
          <div>
            Breakdown calls<strong>{source?.breakdowns ?? '—'}</strong>
          </div>
          <div>
            Total calls
            <strong>{source ? Number(source.visits) + Number(source.breakdowns) : '—'}</strong>
          </div>
        </div>
      </section>
      <section className="ticket-section amc-three">
        <h3 className="full">
          <Package />
          Covered product
        </h3>
        <label>
          Product
          <select
            name="productIndex"
            value={selected}
            required
            onChange={(e) => setSelection({ source, index: Number(e.target.value) })}
          >
            {source?.items.map((p, i) => (
              <option key={i} value={i}>
                {productDescription(p)}
                {source.items.length > 1 ? ' · ' + (p.serial || p.model || i + 1) : ''}
              </option>
            ))}
          </select>
        </label>
        <Readout label="Model number" value={item?.model} />
        <Readout label="Serial number" value={item?.serial} />
      </section>
      <section className="ticket-section amc-three">
        <h3 className="full">
          <MessageSquare />
          Problem reported by customer
        </h3>
        <label className="full">
          Problem description
          <textarea name="issue" required maxLength={12000} rows={4} defaultValue={ticket.issue} />
        </label>
        <label data-display={amcDate(day)}>
          Requested date
          <input
            type="date"
            name="promisedDay"
            value={day}
            required={!!time}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <label>
          Requested time
          <input
            type="time"
            name="promisedTime"
            value={time}
            required={!!day}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <label>
          Priority
          <select name="priority" defaultValue={ticket.priority}>
            <option>Normal</option>
            <option>High</option>
          </select>
        </label>
      </section>
    </>
  )
}
