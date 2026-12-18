export function ticketGroups(tickets) {
  const today = new Date()
  const year = today.getFullYear()
  const month = today.getMonth()
  const quarter = month - month % 3

  function previousPeriod(start, length) {
    const from = new Date(year, start - length, 1)
    const until = new Date(year, start, 1)
    return tickets.filter(({ date }) => date >= from && date < until)
  }

  return {
    'New tickets': tickets.filter(ticket => ticket.status === 'New'),
    'Pending tickets': tickets.filter(ticket => ticket.status === 'Pending'),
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

  const current = tickets.filter(({ date }) =>
    (!from || date >= from) && (!until || date < until)
  )
  const completed = current.filter(ticket => ticket.status === 'Completed').length

  return {
    completed,
    total: current.length,
    percent: current.length ? Math.round(completed * 100 / current.length) : 0,
  }
}

export function customerKey(ticket) {
  const id = ticket.customer?.trim()
  if (id) return 'id:' + id
  if (ticket.historyKey) return ticket.historyKey

  const name = ticket.name.trim().toLowerCase()
  const email = ticket.email?.trim().toLowerCase()
  const mobile = ticket.mobile?.replace(/\D/g, '')
  if (email) return JSON.stringify([name, 'email', email])
  if (mobile) return JSON.stringify([name, 'mobile', mobile])
  return 'job:' + ticket.id
}
