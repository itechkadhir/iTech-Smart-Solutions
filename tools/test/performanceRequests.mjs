import assert from 'node:assert/strict'

const ticket = 'iTSS2026-2027/024521SA'
const catalog = {
  batch: 1,
  term: '',
  department: '',
  descending: false,
  catalogOrder: true,
  includeCounts: true,
}
const tickets = { batch: 1, term: '', includeApproval: true }
const page = (total, size) => (data) => data.total === total && data.rows.length === size
const routes = [
  [
    'customers',
    'customers/search',
    { history: true, register: true, term: '', batch: 1 },
    (data) => data.total === 50000 && data.rows.length > 0,
  ],
  ['ticketPage', 'tickets/search', tickets, page(100000, 60)],
  [
    'ticketNumber',
    'tickets/search',
    { ...tickets, term: ticket },
    (data) => data.total === 1 && data.rows[0].id === ticket,
  ],
  ['products', 'products/search', catalog, page(25000, 10)],
  ['services', 'services/search', { ...catalog, term: '810005' }, page(1, 1)],
  ['quotations', 'quotations/history', { term: '', page: 1, includeCounts: false }, page(25000, 10)],
  [
    'tasks',
    'tc/state',
    null,
    (data) => data.tasks.length === 2000 && data.tasks.every((t) => !t.completedAt),
  ],
  ['customerTickets', 'tickets/search', { ...tickets, term: 'customer 42125' }, page(2, 2)],
  ['approved', 'tickets/search', { ...tickets, approvals: ['Approved'] }, page(1000, 60)],
  ['unapproved', 'tickets/search', { ...tickets, approvals: ['Not approved'] }, page(99000, 60)],
  ['history', 'tickets/history', { key: 'id:C1', batch: 1 }, page(2, 2)],
  ['calendar', 'tc/today', null, (data) => Array.isArray(data)],
  [
    'ticketDetails',
    'tickets/' + encodeURIComponent(ticket) + '?view=history',
    null,
    (data) => data.id === ticket,
  ],
  [
    'dashboard',
    'tickets?view=dashboard&recent=4&zone=Asia%2FKolkata',
    null,
    (data) => data.recent.length === 4 && data.summary.length > 0,
  ],
  [
    'taskSearch',
    'tc/search?q=Inspection%201999',
    null,
    (data) => Array.isArray(data) && data.some((row) => row.id === 'task1999'),
  ],
]

export const routeCount = routes.length
export function routeIndex(name) {
  const index = routes.findIndex(route => route[0] === name)
  assert.ok(index >= 0, 'Unknown load scenario')
  return index
}

export async function session(origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const response = await fetch(origin + '/api/tc/availability', {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  assert.ok(response.ok)
  const access = await response.json()
  assert.ok(access.binding)
  return { Cookie: response.headers.get('set-cookie').split(';')[0], 'X-TC-Binding': access.binding }
}

export async function request(origin, user, index, profile = false) {
  const [name, path, body, valid] = routes[index % routes.length]
  const start = performance.now()
  let status = 0
  let error, timing
  try {
    const result = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: {
        Origin: origin,
        ...(profile && { 'X-Fixture-Route': name }),
        ...(body && { 'Content-Type': 'application/json' }),
        ...(path.startsWith('tc/') && user),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    status = result.status
    if (profile && result.headers.has('X-Fixture-Profile'))
      timing = JSON.parse(result.headers.get('X-Fixture-Profile'))
    const payload = await result.json()
    if (!result.ok) error = 'HTTP ' + status
    else if (!valid(payload)) error = 'Unexpected response'
  } catch (err) {
    error = err.name
  }
  return { name, status, error, ...(timing && { profile: timing }), ms: Math.round((performance.now() - start) * 10) / 10 }
}

// Recompute percentiles from the raw timings, never by averaging window percentiles.
export function sustainedStats(windows) {
  const rows = windows.flatMap((period) => period.rows)
  const byRoute = Object.groupBy(rows, (row) => row.name)
  const comparison =
    windows.length >= 12
      ? {
          first30Minutes: stats(windows.slice(0, 6).flatMap((period) => period.rows)),
          last30Minutes: stats(windows.slice(-6).flatMap((period) => period.rows)),
        }
      : {}
  return {
    ...stats(rows),
    ...comparison,
    routes: Object.fromEntries(Object.entries(byRoute).map(([name, group]) => [name, stats(group)])),
  }
}

export function stats(results) {
  const times = results.map((x) => x.ms).sort((a, b) => a - b)
  const at = (p) => times[Math.ceil(times.length * p) - 1]
  const failures = results.filter((r) => r.error)
  return {
    requests: times.length,
    failed: failures.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: times.at(-1),
    errors: [...new Set(failures.map((x) => x.name + ': ' + x.error))],
  }
}
