import { modules } from '../../shared/recordOptions.mjs'

export default function TicketSearchFilters({
  priorities, requestType, types, period, onPriorities, onRequestType, onPeriod, onReset,
}) {
  const month = period.length === 7
  return (
    <div className="ticket-search-filters panel" id="ticket-search-filters">
      <label>
        Priority
        <select
          value={priorities.length > 1 ? 'both' : priorities[0] ?? ''}
          onChange={event => onPriorities(event.target.value ? [event.target.value] : [])}
        >
          <option value="">All priorities</option>
          {priorities.length > 1 && <option value="both" disabled>{priorities.join(' + ')}</option>}
          {modules.tickets.filters.priorities.map(priority => (
            <option key={priority}>{priority}</option>
          ))}
        </select>
      </label>
      <label>
        Month
        <input
          type="month"
          placeholder="YYYY-MM"
          pattern="[0-9]{4}-(0[1-9]|1[0-2])"
          min="1001-01"
          max="9998-12"
          value={month ? period : ''}
          onChange={event => {
            if (event.target.validity.valid) onPeriod(event.target.value)
          }}
        />
      </label>
      <label>
        Date
        <input
          type="date"
          min="1001-01-01"
          max="9998-12-31"
          value={month ? '' : period}
          onChange={event => {
            if (event.target.validity.valid) onPeriod(event.target.value)
          }}
        />
      </label>
      <label>
        Request type
        <select value={requestType} onChange={event => onRequestType(event.target.value)}>
          {requestType && !types.some(type => type.value === requestType) && <option>{requestType}</option>}
          {types.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <button type="button" className="secondary" onClick={onReset}>Reset filters</button>
    </div>
  )
}
