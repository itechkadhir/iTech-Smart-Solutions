import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from '../frontend/node_modules/vite/dist/node/index.js'
import express from '../backend/node_modules/express/index.js'
import { stage, grantTeamTables } from './test/stage.mjs'
import { migrate } from '../backend/tc/migration.mjs'
import { staffRoutes } from '../backend/signing/staff.js'
import { publicSite } from '../backend/signing/public.js'
import { liveTransfers } from '../backend/signing/store.js'
import { signingConfig } from '../backend/signing/validation.js'
import { newQuotation } from '../frontend/src/quotation.js'

// This process never loads backend/.env, the installed API or the local sender.
const origin = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
const staffOrigin = 'http://127.0.0.1:3125'
const settings = {
  PUBLIC_APP_URL: origin, SIGNING_STAFF_ORIGIN: staffOrigin, REPORT_EMAIL_ENABLED: 'true',
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid', AGREEMENT_SMTP_USER: 'demo@example.invalid',
  AGREEMENT_SMTP_PASS: 'simulation',
}
for (const key of Object.keys(process.env)) {
  if (/^(?:DB_|TC_DB_|SMTP_|AGREEMENT_|SIGNING_|REPORT_|ITECH_)/i.test(key)) delete process.env[key]
}
Object.assign(process.env, settings, { ITECH_SYNTHETIC: '1' })
let simulated = 0
async function mockDelivery(_, data) {
  simulated++
  return { accepted: [data?.to, data?.cc].filter(Boolean) }
}

async function seed(db) {
  const customers = [
    ['DEMO-01', 'Demo Orchard Systems', 'Alex Sample', '9000000001', '', 'orchard@example.invalid', '1 Example Road'],
    ['DEMO-02', 'Demo Maple Studio', 'Priya Sample', '9000000002', '', 'maple@example.invalid', '2 Example Road'],
    ['DEMO-03', 'Demo Bluebell Labs', 'Sam Sample', '9000000003', '', 'labs@example.invalid', '3 Example Road'],
  ]
  await db.query('INSERT INTO customers(customer,name,contact,mobile,whatsapp,email,address) VALUES ?', [customers])
  const requests = [
    ['Service request', 'Notebook', 'Check the display'],
    ['Product sales', '', 'Provide a quote for two monitors'],
    ['Project', 'Network switch', 'Install office network'],
    ['Warranty', 'Printer', 'Test paper feed'],
    ['AMC', 'Desktop', 'Preventive maintenance'],
  ]
  for (const [i, [requestType, product, issue]] of requests.entries()) {
    const [customer, name, contact, mobile, , email, address] = customers[i % customers.length]
    await db.query('INSERT INTO tickets SET ?', {
      id: 'DEMO-000' + (i + 1), customer, name, contact, mobile, email, address,
      requestType, product, issue, department: 'Demo', date: new Date(), brand: '', model: '',
      priority: i === 0 ? 'High' : 'Normal', status: i === 3 ? 'Completed' : 'Pending',
    })
  }
  const quote = newQuotation()
  Object.assign(quote, { number: 'DEMO-Q-001', name: customers[0][1], email: customers[0][5], subject: 'Example quotation' })
  Object.assign(quote.items[0], { name: 'Demo monitor', price: '10000', quantity: '2' })
  await db.query('INSERT INTO quotation_records SET ?', {
    id: quote.id, quoteNumber: quote.number, details: JSON.stringify(quote),
    searchText: [quote.name, quote.number, quote.subject, quote.items[0].name].join(' ').toLowerCase(),
  })
}

await using signing = await mkdtempDisposable(join(tmpdir(), 'itech-demo-sign-'))
await build({
  root: resolve('../frontend'), configFile: resolve('../frontend/vite.sign.config.js'),
  base: '/demo-sign/', logLevel: 'error', build: { outDir: signing.path },
})
await stage(async ({ admin, host, hostPool, featurePool }) => {
  for (const db of [admin, hostPool, featurePool]) {
    const [[row]] = await db.query('SELECT DATABASE() db, @@port port')
    assert.equal(row.db, 'synthetic')
    assert.notEqual(Number(row.port), 3306)
    if (db === admin) {
      await migrate(admin, { enabled: true })
      await grantTeamTables(admin)
    }
  }
  await seed(admin)
  const warranty = { origin: () => origin }
  const config = { ...signingConfig(settings), smtp: true, warranty }
  const transfers = liveTransfers(hostPool, config)
  const signatures = Object.assign(staffRoutes(transfers, settings, mockDelivery), { warranty })
  const api = host.team(hostPool, { pool: featurePool, port: 3125, signatures })
  Object.assign(api.locals, {
    sendReceipt: mockDelivery, reportTransport: mockDelivery,
    quotationTransport: mockDelivery, warrantyTransport: mockDelivery,
  })
  const customer = publicSite(transfers, config, signing.path)
  const server = express()
  server.disable('x-powered-by')
  let requests = 0
  let writes = 0
  const reset = setInterval(() => { requests = writes = 0 }, 60000)
  server.use('/_itech-demo/v1', (req, res) => {
    if (req.hostname !== 'demo.itech.invalid' || (req.headers.origin && req.headers.origin !== origin)) {
      return res.sendStatus(403)
    }
    res.set('X-iTech-Sandbox', 'synthetic-v1')
    res.set('Cache-Control', 'no-store')
    if (++requests > 1200 || (req.method !== 'GET' && ++writes > 400)) {
      return res.status(429).json({ error: 'Demo is busy. Please retry in a minute.' })
    }
    if (req.path.startsWith('/api/')) {
      req.headers.host = '127.0.0.1:3125'
      if (req.headers.origin) req.headers.origin = staffOrigin
      return api(req, res)
    }
    return customer(req, res)
  })
  const listener = server.listen(3125, '127.0.0.1')
  try {
    await once(listener, 'listening')
    console.log('Ready: isolated demo on loopback', process.pid)
    await new Promise(done => {
      const timer = setInterval(() => {
        if (existsSync('.stage/stop-demo-' + process.pid)) done()
      }, 1000)
      process.once('SIGINT', done)
      process.once('SIGTERM', done)
      listener.on('close', () => clearInterval(timer))
    })
  } finally {
    clearInterval(reset)
    listener.close()
    listener.closeAllConnections()
    console.log('Simulated deliveries:', simulated)
  }
})
