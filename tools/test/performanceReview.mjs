import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { stats, request, routeIndex } from './performanceRequests.mjs'

const mainQueries = {
  dashboard: 'summary', quotations: 'quotationPage', ticketNumber: 'matches', customerTickets: 'matches',
}
const focus = Object.keys(mainQueries).map(routeIndex)
const round = n => Math.round(n * 10) / 10
const sum = values => values.reduce((total, n) => total + n, 0)

export function breakdown(rows) {
  const result = {}
  for (const [name, main] of Object.entries(mainQueries)) {
    const group = rows.filter(row => row.name === name && !row.error)
    if (!group.length) continue
    // A follower receives the same result, but owns no SQL or checkout.
    // Keep every HTTP latency and attribute database work only to its owner.
    for (const row of group) {
      const { wait, statements, checkouts } = row.profile
      if (row.profile.shared) {
        assert.equal(checkouts, 0)
        assert.equal(wait, 0)
        assert.deepEqual(statements, {})
        continue
      }
      assert.ok(checkouts > 0 && wait >= 0 && statements[main] >= 0, 'Incomplete timing for ' + name)
      assert.ok(Object.values(statements).every(ms => ms >= 0))
      assert.ok(wait + sum(Object.values(statements)) <= row.ms + 1, 'Double-counted database time')
    }
    const owners = group.filter(row => !row.profile.shared)
    assert.ok(owners.length > 0, 'Missing database timing for ' + name)
    const sample = read => {
      const data = owners.map(row => read(row.profile))
      return { mean: round(sum(data) / data.length), p95: stats(data.map(ms => ({ ms }))).p95 }
    }
    result[name] = {
      ...stats(group),
      shared: group.length - owners.length,
      checkouts: [...new Set(owners.map(row => row.profile.checkouts))],
      wait: sample(p => p.wait),
      database: sample(p => sum(Object.values(p.statements))),
      main: sample(p => p.statements[main]),
      waitPercent: round(100 * sum(owners.map(r => r.profile.wait)) / sum(owners.map(r => r.ms))),
    }
  }
  return result
}

// Simulate 100 independent staff, each making six reads ten seconds apart.
// Start times are fixed. Track delays separately so a missed start cannot hide saturation.
export async function staggered(origin, users, focused) {
  const rows = []
  assert.equal(users.length, 100)
  const start = performance.now()
  await Promise.all(users.map(async (user, i) => {
    for (let round = 0; round < 6; round++) {
      const slot = round * users.length + i
      const due = start + slot * 100
      await pause(Math.max(0, due - performance.now()))
      const lag = Math.max(0, Math.round(performance.now() - due))
      const index = focused ? focus[(i + round) % focus.length] : slot
      const response = await request(origin, user, index, true)
      rows.push({ ...response, lag })
    }
  }))
  return rows
}

export async function focusedBurst(origin, users) {
  const rows = []
  for (let wave = 0; wave < focus.length; wave++) {
    rows.push(...await Promise.all(users.map((user, i) =>
      request(origin, user, focus[(wave + i) % focus.length], true))))
  }
  return rows
}
