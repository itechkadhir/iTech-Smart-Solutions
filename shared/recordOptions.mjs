export const recordPageSize = 10

export function validCustomerMobile(value) {
  const number = value.trim()
  if (!number) return true
  // Keep formatting and leading zeroes. An extension alone is not a phone number.
  const main = number.replace(/(?:ext(?:ension)?\.?|x|#)\s*:?\s*\d+$/i, '').trim()
  return /^\+?[\d\s()./-]+$/.test(main) && /\d/.test(main)
}

export const mobileError = 'Enter a contact number with digits or leave it blank.'
export const promiseError = 'Requested date and time cannot be earlier than the request received date and time.'

export const ticketAmountFields = [
  ['approximateServiceCharge', 'Approximate service charge (₹)'],
  ['advanceAmount', 'Advance amount (₹)'],
]

// DECIMAL(12,2) allows ten digits before the decimal point and two after it.
export const ticketAmountPattern = /^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/

export const departmentOptions = [
  'IT',
  'SECURITY',
  'ELECTRICAL',
  'RETAIL',
  'AUDIO VIDEO AV',
  'INTERCOM',
  'SOFTWARE',
]

export function allowsTicketApproval(requestType) {
  return requestType === 'Service request' || requestType === 'Service request / Calls'
}

export const requestTypes = [
  'Service request',
  'Product sales',
  'Project',
  'AMC',
  'Warranty',
]

export const serviceCallTypes = [
  'On-Call Service',
  'Annual Maintenance Contract',
  'Warranty',
]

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

export const ticketSearchFilters = {
  priorities: ticketFilters.priorities,
  requestTypes,
  approvals: ['Approved', 'Not approved'],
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
