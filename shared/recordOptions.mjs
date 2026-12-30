export const recordPageSize = 10
export const ticketBatchSize = 6 * recordPageSize
export const ticketHistorySize = 3
export const customerActivitySize = 5
export const customerRegisterBatchSize = 6 * recordPageSize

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

// Keep the original request values on the wire so existing tickets and reports
// can be reopened without rewriting stored records.
export const onCallRequest = 'Service request'
export const serviceRequests = [onCallRequest, 'Warranty', 'AMC']
export const ticketRequests = ['Service', 'Sales', 'Project']
export const amcTypes = ['New AMC', 'Existing AMC', 'AMC Renewal']
export function ticketSuffix(type) {
  return type === 'Product sales' ? 'SA' : type === 'Project' ? 'PR' : 'SE'
}
export const requestDetailFields = [
  ['invoiceDate', 'Invoice date'], ['invoiceNumber', 'Invoice number'],
  ['amcType', 'AMC type'], ['amcNumber', 'AMC number'], ['amcExpiry', 'Expiry date'],
]

export function requestLabel(type) {
  if (serviceRequests.includes(type) || type === 'Service request / Calls') return 'Service'
  if (type === 'Product sales') return 'Sales'
  if (type === 'New project / Installation') return 'Project'
  return type
}

export function serviceLabel(type) {
  if (type === onCallRequest || type === 'Service request / Calls') return 'On-Call Service'
  if (type === 'Annual Maintenance Contract') return 'AMC'
  return type
}

export const serviceCallStatuses = [
  'Completed',
  'Product taken to the service center',
  'Cancellation requested by the customer',
  'Escalated or refused by the service engineer',
]

export const serviceCallTypes = [
  'On-Call Service',
  'Annual Maintenance Contract',
  'Warranty',
]

// Quotation acceptance supplies the report charges for these tickets only.
export function quotationReportType(requestType) {
  if (requestType === onCallRequest) return 'On-Call Service'
  if (requestLabel(requestType) === 'Project') return 'Project'
}

// Sales keeps its existing edit/resend flow until a response or revision
// needs preserving. Never replace an accepted issue in place.
export function requiresQuotationRevision(quote, { reportType, sale }) {
  return Boolean(quote.emailedAt && (reportType || (sale && (quote.response || quote.series || quote.deliveryAcceptedNumber))))
}

// Reports store the full AMC name even though both forms display "AMC".
export function reportServiceType(requestType) {
  if (requestType === 'AMC') return 'Annual Maintenance Contract'
  if (requestType === 'Warranty') return 'Warranty'
  return quotationReportType(requestType) ?? 'On-Call Service'
}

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
  statuses: ['Pending', 'Completed'],
  priorities: ['High', 'Normal'],
}

export const modules = {
  amc: {
    sorts: { '': 'Newest first', dateAsc: 'Oldest first', expiry: 'Expiry: earliest', expiryDesc: 'Expiry: latest', status: 'Status', ...names },
    filters: { statuses: ['Active', 'Upcoming', 'Expired'] },
  },
  customers: {
    sorts: { '': 'Newest first', serialAsc: 'Oldest first', ...names },
  },
  tickets: {
    sorts: { ...history, ...names },
    filters: { ...ticketFilters, approvals: ['Approved', 'Not approved'] },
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

export function validOptions(module, { sort = '', statuses = [], priorities = [], approvals = [] }) {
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
    allowed(priorities, filters?.priorities) &&
    allowed(approvals, filters?.approvals) && new Set(approvals).size === approvals.length
  )
}

// Legacy receipts can already include the brand in their description.
export function productDescription({ brand, description }) {
  if (!brand || description === brand || description.startsWith(brand + ' ')) return description
  return brand + ' ' + description
}
