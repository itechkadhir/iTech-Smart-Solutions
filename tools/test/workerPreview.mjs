import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from '../../frontend/node_modules/vite/dist/node/index.js'
import { migrate } from '../../backend/tc/migration.mjs'
import { staffRoutes } from '../../backend/signing/staff.js'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { signingConfig } from '../../backend/signing/validation.js'
import { stage, grantTeamTables } from './stage.mjs'

// Standalone rehearsal. No launcher, .env, tunnel, real mail or existing schema.
const mail = {
  AGREEMENT_SMTP_HOST: 'smtp.example.invalid',
  AGREEMENT_SMTP_USER: 'preview@example.invalid',
  AGREEMENT_SMTP_PASS: 'fixture',
}
Object.assign(process.env, mail, { ITECH_TEST_WORKER: '1' })
async function simulateMail(_, data) {
  console.log('Simulated delivery only. No message sent.')
  return { accepted: [data?.to, data?.cc].filter(Boolean) }
}

await using signing = await mkdtempDisposable(join(tmpdir(), 'itech-local-signing-'))
await build({
  root: resolve('../frontend'),
  configFile: resolve('../frontend/vite.sign.config.js'),
  logLevel: 'error',
  build: { outDir: signing.path },
})
await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  let transfers
  const customer = await serve(origin => {
    const config = signingConfig({ PUBLIC_APP_URL: origin, SIGNING_LOCAL_ONLY: 'true' })
    transfers = liveTransfers(hostPool, config)
    return publicSite(transfers, config, signing.path)
  }, { signing: true })
  const staff = await serve(origin => {
    const signatures = staffRoutes(transfers, {
      ...mail,
      SIGNING_STAFF_ORIGIN: origin,
      PUBLIC_APP_URL: customer.origin,
      SIGNING_LOCAL_ONLY: 'true',
      REPORT_EMAIL_ENABLED: 'true',
      REPORT_NOTIFY_FALLBACK: 'true',
    }, simulateMail)
    const app = host.team(hostPool, { pool: featurePool, port: new URL(origin).port, signatures })
    Object.assign(app.locals, {
      sendReceipt: simulateMail, reportTransport: simulateMail,
      quotationTransport: simulateMail, warrantyTransport: simulateMail,
    })
    return app
  })
  const get = async (origin, path) => {
    const reply = await fetch(origin + path)
    assert.equal(reply.status, 200, path)
    return reply
  }
  assert.equal((await (await get(staff.origin, '/api/health')).json()).status, 'ok')
  assert.match(await (await get(staff.origin, '/')).text(), /id="root"/)
  assert.match(await (await get(customer.origin, '/sign/')).text(), /<script/)
  assert.equal((await fetch(customer.origin + '/api/tickets')).status, 404)
  for (const term of ['amc-terms', 'amc-terms?original=1', 'warranty-terms',
    'product-receipt-terms', 'challan-terms/new', 'challan-terms/service']) {
    const pdf = await get(staff.origin, '/api/' + term)
    assert.equal(pdf.headers.get('content-type'), 'application/pdf')
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  }
  console.log('PASS local UI, signing site separation, backend health and six PDF routes')
  if (process.argv.includes('--check')) return
  console.log('Temporary iTech preview at', staff.origin)
  console.log('Use sample data only. Mail is simulated. Press Ctrl+C to discard this preview.')
  await once(process, 'SIGINT')
})
