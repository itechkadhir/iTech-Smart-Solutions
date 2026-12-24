export { customerKey } from '../../shared/customerKey.mjs'

// Keep stored request types and filter values stable for existing tickets.
export const serviceSubtypes = [
  { value: 'Service request', label: 'On-Call Service' },
  { value: 'Warranty', label: 'Warranty' },
  { value: 'AMC', label: 'AMC' },
]

export function requestTypeLabel(type) {
  if (type === 'Product sales') return 'Sales'
  if (type === 'Service request / Calls') return 'Service · On-Call Service'
  const subtype = serviceSubtypes.find(option => option.value === type)
  return subtype ? 'Service · ' + subtype.label : type
}

// Keep the initial status for workflow and dashboard counts, but hide it on individual tickets.
export function visibleServiceType(ticket) {
  return ticket.requestType === 'Product sales' ? undefined : ticket.serviceCategory
}

export function visibleTicketIssue(record, ticket = record) {
  return ticket.requestType === 'Product sales' || record.requestType === 'Product sales'
    ? undefined
    : record.issue
}

// Older signed snapshots omit the request type. Keep their original details for display.
export function reportTicket(ticket, signed) {
  const record = signed?.snapshot.ticket ?? ticket
  return ticket.requestType === 'Product sales'
    ? { ...record, requestType: ticket.requestType, issue: undefined }
    : record
}

export function ticketStatusLabel(status) {
  return status === 'New' ? '' : status
}

export function ticketGroupFilter(group, today = new Date()) {
  if (!group) return {}
  if (group === 'New tickets') return { groupStatus: 'New' }
  if (group === 'Pending tickets') return { groupStatus: 'Pending' }
  const month = today.getMonth()
  const quarter = group === 'Last quarter'
  const end = quarter ? month - (month % 3) : month
  const boundary = (index) =>
    new Date(today.getFullYear(), index, 1).toISOString().slice(0, 16)
  return { from: boundary(end - (quarter ? 3 : 1)), until: boundary(end) }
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
    'New tickets': tickets.filter((ticket) => ticket.status === 'New'),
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
