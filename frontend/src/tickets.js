export { customerKey } from '../../shared/customerKey.mjs'

export function ticketGroupFilter(group, today = new Date()) {
  if (!group) return {}
  if (group === 'Completed tickets') return { groupStatus: 'Completed' }
  if (group === 'Pending tickets') return { groupStatus: 'Pending' }
  const month = today.getMonth()
  const quarter = group === 'Last quarter'
  const end = quarter ? month - (month % 3) : month
  const boundary = (index) =>
    new Date(today.getFullYear(), index, 1).toISOString().slice(0, 16)
  return { from: boundary(end - (quarter ? 3 : 1)), until: boundary(end) }
}

// Convert local calendar boundaries to the UTC minutes accepted by ticket search.
export function ticketPeriodFilter(group, period) {
  const range = ticketGroupFilter(group)
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(period)) return range
  const [year, month, day] = period.split('-').map(Number)
  const start = new Date(year, month - 1, day ?? 1)
  const end = day ? new Date(year, month - 1, day + 1) : new Date(year, month, 1)
  const from = start.toISOString().slice(0, 16)
  const until = end.toISOString().slice(0, 16)
  return {
    ...range,
    from: range.from > from ? range.from : from,
    until: range.until < until ? range.until : until,
  }
}

export function countTickets(rows) {
  return rows.reduce((total, row) => total + (row.weight ?? 1), 0)
}

export function ticketGroups(tickets) {
  const today = new Date()
  const year = today.getFullYear()
  const month = today.getMonth()
  const quarter = month - (month % 3)

  function previousPeriod(start, length) {
    const from = new Date(year, start - length, 1)
    const until = new Date(year, start, 1)
    return tickets.filter(({ date }) => date >= from && date < until)
  }

  return {
    'Completed tickets': tickets.filter((ticket) => ticket.status === 'Completed'),
    'Pending tickets': tickets.filter((ticket) => ticket.status === 'Pending'),
    'Last month': previousPeriod(month, 1),
    'Last quarter': previousPeriod(quarter, 3),
  }
}

export function fiscalYear(date = new Date()) {
  return date.getMonth() < 3 ? date.getFullYear() - 1 : date.getFullYear()
}

export function fiscalYears(tickets) {
  const current = fiscalYear()
  const years = new Set(Array.from({ length: 5 }, (_, index) => current - index))
  for (const ticket of tickets) {
    years.add(fiscalYear(ticket.date))
  }
  return [...years].sort((a, b) => b - a)
}

export function completionSummary(tickets, start, end) {
  const from = start ? new Date(start + 'T00:00:00') : null
  const until = end ? new Date(end + 'T00:00:00') : null
  if (until) until.setDate(until.getDate() + 1)

  const current = tickets.filter(
    ({ date }) => (!from || date >= from) && (!until || date < until),
  )
  const completed = countTickets(current.filter((ticket) => ticket.status === 'Completed'))
  const total = countTickets(current)

  return {
    completed,
    total,
    percent: total ? Math.round((completed * 100) / total) : 0,
  }
}
