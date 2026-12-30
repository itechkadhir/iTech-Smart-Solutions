import assert from 'node:assert/strict'
import express from '../../backend/node_modules/express/index.js'
import { once } from 'node:events'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { teamAccess } from '../../backend/tc/team.mjs'
import { reviewOf } from '../../backend/signing/approvalReview.js'
import { newQuotation } from '../../frontend/src/quotation.js'

assert.ok(process.send && global.gc, 'Run via the performance test launcher')
const counts = {
  customers: 50000,
  tickets: 100000,
  products: 25000,
  service_catalog: 25000,
  quotation_records: 25000,
  tc_tasks: 2000,
  ticket_approvals: 1000,
}

async function seed(db) {
  const [[info]] = await db.query('SELECT DATABASE() AS db, @@port AS port')
  assert.equal(info.db, 'synthetic')
  assert.notEqual(Number(info.port), 3306)
  await migrate(db, { enabled: true })
  await grantTeamTables(db)
  await db.query('DELETE FROM products')
  await db.query(`INSERT INTO customers (customer,name,type,contact,mobile,whatsapp,email,address,gst)
    SELECT CONCAT('C',seq), CONCAT('Customer ',seq), 'Company','Test', CONCAT('91000',LPAD(seq,5,'0')),
      '', CONCAT(seq,'@example.invalid'), 'Sample address', CONCAT('GST',seq) FROM seq_1_to_50000`)
  for (let block = 0; block < 10; block++) {
    await db.query(
      `INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,
        priority,requestType,product,brand,model,issue,date,createdAt)
      SELECT CONCAT('iTSS2026-2027/',LPAD(n,6,'0'),'SA'),c.customer,c.name,c.contact,c.mobile,c.email,
        c.address,'IT',IF(n%5=0,'High','Normal'),'Product sales','','','','Sample request',
        '2026-01-01' + INTERVAL (n*11%365) DAY, '2026-01-01' + INTERVAL n SECOND
      FROM (SELECT seq + ? AS n FROM seq_1_to_10000) s
      JOIN customers c ON c.customer=CONCAT('C',1+(n-1)%50000)`,
      [block * 10000],
    )
  }
  const [rows] = await db.query('SELECT * FROM tickets ORDER BY id LIMIT 1000')
  await db.query('INSERT INTO ticket_approvals (ticketId,reviewHash,signedAt,expiresAt) VALUES ?', [
    rows.map((r) => [r.id, reviewOf(r, []).hash, '2026-09-01', '2026-09-01']),
  ])
  for (const [table, type] of [
    ['products', 'HSN'],
    ['service_catalog', 'SAC'],
  ]) {
    await db.query(
      `INSERT INTO ?? (name,department,description,displayOrder,classificationCode,classificationType)
      SELECT CONCAT(?, ' ', 1+(seq-1)%5000), CONCAT('Team ',FLOOR((seq-1)/5000)), 'Sample',seq,
      810000+seq,? FROM seq_1_to_25000`,
      [table, type, type],
    )
  }
  for (let i = 0; i < counts.quotation_records; i += 250) {
    const values = Array.from({ length: 250 }, (_, j) => {
      const n = i + j + 1
      const q = { ...newQuotation(), number: 'Q-' + n, name: 'Customer ' + n }
      Object.assign(q.items[0], { name: 'Sample', price: '2500' })
      return [q.id, q.number, JSON.stringify(q), q.number + ' ' + q.name]
    })
    await db.query('INSERT INTO quotation_records (id,quoteNumber,details,searchText) VALUES ?', [values])
  }
  const { workspace, board } = teamAccess({}).resolveAccess({
    method: 'GET',
    path: '/availability',
    headers: {},
    res: { cookie() {} },
  })
  const owner = [workspace, board]
  await db.query('INSERT INTO tc_revisions (workspace,member_ref,revision) VALUES (?,?,1)', owner)
  await db.query('INSERT INTO tc_lists (workspace,member_ref,id,position,name) VALUES ?', [
    Array.from({ length: 10 }, (_, i) => [...owner, 'list' + i, i, 'List ' + i]),
  ])
  const tasks = Array.from({ length: counts.tc_tasks }, (_, i) => [
    ...owner,
    'task' + i,
    'list' + (i % 10),
    i,
    JSON.stringify({
      title: 'Inspection ' + i,
      notes: '',
      parentId: null,
      completedAt: null,
      createdAt: '2026-01-01T06:00:00Z',
      priority: 'normal',
      scope: 'work',
      repeat: 'none',
      due: null,
      schedule: null,
    }),
  ])
  await db.query('INSERT INTO tc_tasks (workspace,member_ref,id,list_id,position,details) VALUES ?', [tasks])
  for (const [table, count] of Object.entries(counts)) {
    const [[row]] = await db.query('SELECT COUNT(*) AS n FROM ??', [table])
    assert.equal(row.n, count, table)
  }
  await db.query(
    'ANALYZE TABLE tickets, customers, ticket_approvals, products, service_catalog, quotation_records',
  )
}

const mib = (bytes) => Math.round(bytes / 104857.6) / 10
await stage(
  async ({ admin, serve, host, hostPool, featurePool }) => {
    await seed(admin)
    const profile = process.argv.includes('--p5f')
      ? (await import('./performanceProfile.mjs')).profileReads(hostPool)
      : null
    let plans
    const api = { started: 0, finished: 0, errors: 0, aborted: 0, inFlight: 0, peak: 0 }
    const { origin } = await serve(
      (url) => {
        const listener = express()
        if (profile) listener.use('/api', profile.middleware)
        listener.use('/api', (req, res, next) => {
          api.started++
          api.peak = Math.max(api.peak, ++api.inFlight)
          res.once('close', () => {
            api.inFlight--
            if (!res.writableFinished) api.aborted++
            else {
              api.finished++
              if (res.statusCode >= 400) api.errors++
            }
          })
          next()
        })
        listener.use(host.team(hostPool, { pool: featurePool, port: Number(new URL(url).port) }))
        return listener
      },
      { worker: false },
    )
    const loop = monitorEventLoopDelay({ resolution: 20 })
    loop.enable()
    let busy = false
    let peak = 0
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage.rss())
    }, 250)
    async function sample(collect = false) {
      if (busy) return
      busy = true
      try {
        const [status] = await admin.query(`SHOW GLOBAL STATUS WHERE Variable_name IN
        ('Threads_connected','Threads_running','Max_used_connections','Aborted_clients','Aborted_connects')`)
        const database = Object.fromEntries(status.map((x) => [x.Variable_name, Number(x.Value)]))
        const heap = process.memoryUsage().heapUsed
        if (collect && profile && !plans) plans = await profile.plans(admin)
        if (collect) global.gc()
        const { rss, heapUsed, external } = process.memoryUsage()
        process.send?.({
          type: 'sample',
          plans: collect && profile ? plans : undefined,
          time: Date.now(),
          api: { ...api },
          database,
          rss: mib(rss),
          peak: mib(Math.max(peak, rss)),
          heap: mib(heap),
          external: mib(external),
          retained: collect ? mib(heapUsed) : null,
          loopP95ms: Math.round(loop.percentile(95) / 1e5) / 10,
          loopMaxMs: Math.round(loop.max / 1e6),
        })
        loop.reset()
        peak = 0
      } finally {
        busy = false
      }
    }
    const timer = setInterval(
      () => sample().catch((err) => process.send?.({ type: 'error', message: err.message })),
      5000,
    )
    const stopped = once(process, 'disconnect')
    process.on('message', (action) => {
      if (action === 'collect')
        sample(true).catch((err) => process.send?.({ type: 'error', message: err.message }))
    })
    try {
      process.send({ type: 'ready', origin, counts })
      await stopped
    } finally {
      clearInterval(timer)
      clearInterval(sampler)
      loop.disable()
    }
  },
  { connectionLimit: 5 },
)
