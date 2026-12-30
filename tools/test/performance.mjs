import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { historyProbe } from './performanceBrowser.mjs'
import { request, routeCount, session, stats, sustainedStats } from './performanceRequests.mjs'

const profile = process.argv.includes('--p5f')
const review = profile ? await import('./performanceReview.mjs') : null
const smoke = process.argv.includes('--smoke')
if (profile) assert.ok(!smoke && !process.argv.includes('--four-hours'))
const windows = profile ? 2 : smoke ? 1 : process.argv.includes('--four-hours') ? 48 : 24
const windowMs = smoke ? 15000 : 300000
const run = join('.stage', (profile ? 'p5f-' : 'p4e-') + Date.now())
mkdirSync(run, { recursive: true })
console.log('Performance evidence:', run)
const report = { smoke, started: new Date(), phases: [], browser: [] }
const write = () => writeFileSync(join(run, 'summary.json'), JSON.stringify(report, null, 2))
const log = (name, data) => appendFileSync(join(run, name + '.jsonl'), JSON.stringify(data) + '\n')
const samples = []
let phase = 'setup'
let failure
const child = fork(new URL('./performanceServer.mjs', import.meta.url), profile ? ['--p5f'] : [], {
  execArgv: ['--expose-gc'],
  windowsHide: true,
  env: Object.fromEntries(
    ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'USERPROFILE', 'LOCALAPPDATA'].map((key) => [
      key,
      process.env[key],
    ]),
  ),
})
const exited = once(child, 'exit')
child.on('message', (data) => {
  if (data.type === 'error') failure = new Error(data.message)
  if (data.type === 'sample') {
    const sample = { ...data, phase }
    samples.push(sample)
    log('memory', sample)
  }
})
const results = []
const sustained = []
let browser
function addPhase(name, rows, elapsed) {
  const item = {
    name,
    seconds: Math.round(elapsed / 100) / 10,
    ...stats(rows),
    ...(review && { profile: review.breakdown(rows) }),
    ...(rows[0]?.lag !== undefined && { maxStartLagMs: Math.max(...rows.map(row => row.lag)) }),
    routes: Object.fromEntries(
      Object.entries(Object.groupBy(rows, (x) => x.name)).map(([key, group]) => [key, stats(group)]),
    ),
  }
  report.phases.push(item)
  results.push(...rows)
  const period = { phase: name, rows }
  if (name.startsWith('steady-')) sustained.push(period)
  log('requests', period)
  write()
  console.log(name, item.requests, 'requests, failed', item.failed, 'p95 ms', item.p95, ...item.errors)
}
async function collect() {
  const last = samples.length
  for (let n = 0; n < 50; n++) {
    if (failure) throw failure
    if (n % 10 === 0) child.send('collect')
    await pause(100)
    if (samples.slice(last).some((m) => m.retained !== null)) return
  }
  throw Error('No memory sample')
}
async function inspect(cycles) {
  const data = await browser.run(cycles)
  report.browser.push({ phase, time: Date.now(), ...data })
  await collect()
  write()
}
try {
  const ready = await Promise.race([
    once(child, 'message').then(([message]) => message),
    exited.then(() => {
      throw Error('Performance fixture exited before startup')
    }),
  ])
  assert.equal(ready.type, 'ready')
  const { origin, counts } = ready
  report.records = counts
  console.log('Isolated fixture ready', counts)
  const users = []
  for (let i = 0; i < 100; i++) users.push(await session(origin))
  assert.equal(new Set(users.map((u) => u.Cookie)).size, users.length)
  phase = 'warmup'
  const initial = []
  for (let i = 0; i < routeCount; i++) initial.push(await request(origin, users[0], i, profile))
  addPhase(
    phase,
    initial,
    initial.reduce((sum, row) => sum + row.ms, 0),
  )
  assert.equal(stats(initial).failed, 0, 'Fixture response mismatch')
  browser = await historyProbe(origin)
  await inspect(3)
  for (const level of [10, 25, 50, 100]) {
    phase = 'burst-' + level
    const rows = []
    const start = performance.now()
    // Each wave starts one request per session at the same instant.
    for (let wave = 0; wave < (smoke ? 1 : 6); wave++) {
      rows.push(
        ...(await Promise.all(
          users.slice(0, level).map((user, index) => request(origin, user, wave * level + index, profile)),
        )),
      )
    }
    addPhase(phase, rows, performance.now() - start)
    await collect()
  }

  if (review) {
    report.plans = samples.find(s => s.plans)?.plans
    assert.equal(Object.keys(report.plans ?? {}).length, 5)
    phase = 'focused-burst-100'
    const start = performance.now()
    const rows = await review.focusedBurst(origin, users)
    addPhase(phase, rows, performance.now() - start)
    await collect()
  }
  const steady = performance.now()
  report.sustainedStart = new Date()
  for (let i = 0; i < windows; i++) {
    phase = 'steady-' + (i + 1)
    const start = performance.now()
    const rows = []
    if (review) {
      phase = i === 0 ? 'steady-mixed-100' : 'steady-focused-100'
      const measured = await review.staggered(origin, users, i === 1)
      addPhase(phase, measured, performance.now() - start)
      await inspect(5)
      continue
    }
    const interval = smoke ? 1000 : 10000
    const until = start + windowMs
    // Ten independent sessions, staggered so one request starts per second.
    await Promise.all(
      users.slice(0, 10).map(async (user, index) => {
        for (let n = 0; n < windowMs / interval; n++) {
          const due = start + n * interval + (index * interval) / 10
          await pause(Math.max(0, due - performance.now()))
          if (failure || child.exitCode !== null) throw failure ?? Error('Fixture stopped')
          if (performance.now() >= until) break
          rows.push(await request(origin, user, n + index))
        }
      }),
    )
    await pause(Math.max(0, until - performance.now()))
    addPhase(phase, rows, performance.now() - start)
    await inspect(5)
  }
  report.sustainedSeconds = (performance.now() - steady) / 1000
  report.sustainedEnd = new Date()
  const periods = report.phases.filter((p) => p.name.startsWith('steady-'))
  const retained = samples.filter((x) => x.phase.startsWith('steady-') && x.retained !== null)
  report.sustained = sustainedStats(sustained)
  report.metrics = {
    samples: samples.length,
    api: samples.at(-1).api,
    peakRssMiB: Math.max(...samples.map((x) => x.peak)),
    maxConnections: Math.max(...samples.map((x) => x.database.Max_used_connections)),
    maxRunning: Math.max(...samples.map((x) => x.database.Threads_running)),
    retainedStartMiB: retained[0].retained,
    retainedEndMiB: retained.at(-1).retained,
    firstP95: periods[0].p95,
    lastP95: periods.at(-1).p95,
    cycles: report.browser.reduce((n, b) => n + b.cycles, 0),
    duplicates: report.browser.reduce((n, b) => n + b.duplicates, 0),
    browserErrors: report.browser.at(-1).errors,
    browserRequests: report.browser.at(-1).requests,
    sessionRequests: users.length,
    ...stats(results),
  }
  console.log('Summary', report.metrics)
  assert.ok(
    periods.every((x) => x.requests === (profile ? 600 : smoke ? 150 : 300)),
    'Missed scheduled API calls',
  )
  assert.equal(report.metrics.failed + report.metrics.duplicates + report.metrics.browserErrors, 0)
  const { api } = report.metrics
  assert.equal(api.started, results.length + report.metrics.sessionRequests + report.metrics.browserRequests)
  assert.equal(api.finished, api.started)
  assert.equal(api.errors + api.aborted, 0)
  assert.ok(report.metrics.maxConnections <= 11)
  if (failure) throw failure
  report.passed = true
} finally {
  try {
    await browser?.close()
  } finally {
    if (child.connected) child.disconnect()
  }
  const [code] = await exited
  report.fixtureExit = code
  report.finished = new Date()
  write()
  assert.equal(code, 0, 'Fixture cleanup failed')
}
