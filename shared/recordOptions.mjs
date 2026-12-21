export const recordPageSize = 10

// These keys double as the allowlist for the server's order and filter parameters.
const created = {
  latest: 'Latest first',
  oldest: 'Oldest first',
}
const names = { az: 'Name: A–Z', za: 'Name: Z–A' }
const workflow = { priority: 'Priority', status: 'Status' }
const history = {
  '': 'Ticket date: newest',
  dateAsc: 'Ticket date: oldest',
  ...created,
  ...workflow,
}
const ticketFilters = {
  statuses: ['New', 'Pending', 'Completed'],
  priorities: ['High', 'Normal'],
}

export const modules = {
  customers: {
    sorts: { '': 'Newest first', serialAsc: 'Oldest first', ...names },
  },
  tickets: {
    sorts: { ...history, ...names },
    filters: ticketFilters,
  },
  activity: { sorts: history, filters: ticketFilters },
  tasks: {
    sorts: { '': 'Manual order', ...created, ...names, ...workflow },
    filters: { statuses: ['Open', 'Completed'], priorities: ['High', 'Normal', 'Low'] },
  },
  calendar: {
    sorts: { '': 'Scheduled time', ...created, ...names, priority: 'Priority' },
    filters: { priorities: ['High', 'Normal', 'Low'] },
  },
}

export function validOptions(module, { sort = '', statuses = [], priorities = [] }) {
  const { sorts, filters } = modules[module]
  function allowed(values, choices = []) {
    return (
      Array.isArray(values) &&
      values.length <= choices.length &&
      values.every((value) => choices.includes(value))
    )
  }
  return (
    typeof sort === 'string' &&
    Object.hasOwn(sorts, sort) &&
    allowed(statuses, filters?.statuses) &&
    allowed(priorities, filters?.priorities)
  )
}
