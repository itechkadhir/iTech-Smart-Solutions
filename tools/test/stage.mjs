import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join, resolve, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { build } from '../../frontend/node_modules/vite/dist/node/index.js'
import react from '../../frontend/node_modules/@vitejs/plugin-react/dist/index.js'
import mysql from '../../backend/node_modules/mysql2/promise.js'
import { installTicketSubmissions } from '../../backend/ticketSubmissionMigration.js'
import { grantQuotationLinks, migrateQuotationLinks } from '../../backend/quotationLinkMigration.js'
import { grantProducts, migrateProducts } from '../../backend/products/migration.js'
import { createRequire } from 'node:module'

const token = () => randomBytes(20).toString('hex')
const bin = 'C:/xampp/mysql/bin'
export async function freePort() {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const { port } = s.address()
  await new Promise((resolve) => s.close(resolve))
  return port
}

export async function database(dir) {
  const data = join(dir, 'data')
  const password = token(),
    port = await freePort()
  assert.notEqual(port, 3306)
  try {
    execFileSync(
      join(bin, 'mariadb-install-db.exe'),
      ['--datadir=' + data, '--password=' + password, '--port=' + port, '--silent'],
      { cwd: dir, windowsHide: true, stdio: 'pipe' },
    )
  } catch (err) {
    throw Error(
      'Temporary installer failed ' +
        err.code +
        ' ' +
        String(err.stderr).replaceAll(password, '[removed]'),
    )
  }
  const processDb = spawn(
    join(bin, 'mysqld.exe'),
    [
      '--no-defaults',
      '--datadir=' + data,
      '--tmpdir=' + data,
      '--basedir=C:/xampp/mysql',
      '--bind-address=127.0.0.1',
      '--port=' + port,
      '--skip-name-resolve',
      '--skip-log-bin',
      '--console',
    ],
    { cwd: dir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let diagnostics = ''
  processDb.stderr.on('data', (chunk) => {
    diagnostics += chunk
  })
  const config = {
    host: '127.0.0.1',
    port,
    user: 'root',
    password,
    dateStrings: true,
    connectTimeout: 500,
  }
  try {
    let admin
    for (let i = 0; i < 100; i++) {
      if (processDb.exitCode !== null) throw Error(diagnostics.slice(-900))
      try {
        admin = await mysql.createConnection(config)
        break
      } catch {
        await pause(120)
      }
    }
    if (!admin) throw Error('Private MariaDB not ready: ' + diagnostics.slice(-600))
    const [[row]] = await admin.query('SELECT @@datadir AS path,VERSION() AS version')
    assert.equal(realpathSync(row.path), realpathSync(data))
    console.log('Disposable MariaDB', row.version)
    await admin.query(
      'CREATE DATABASE synthetic CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    )
    await admin.query('USE synthetic')
    await admin.query(readFileSync('../backend/quotationSchema.sql', 'utf8'))
    const schema = readFileSync('../backend/schema.sql', 'utf8')
    for (const s of schema.split(';')) if (s.trim()) await admin.query(s)
    await migrateProducts(admin)
    await migrateQuotationLinks(admin)
    const users = {}
    for (const user of ['test_host', 'test_tc']) {
      users[user] = { ...config, user, password: token(), database: 'synthetic' }
      await admin.query("CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?", [
        user,
        users[user].password,
      ])
    }
    await grantProducts(admin, 'synthetic', 'test_host')
    await grantQuotationLinks(admin, 'synthetic', 'test_host')
    await installTicketSubmissions(admin, 'synthetic', 'test_host')
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.quotation_records TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.ticket_sequences TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.amc_sequences TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.amc_contracts TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.delivery_challans TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.project_delivery_challans TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.delivery_challan_sequences TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.product_receipts TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.product_receipt_sequences TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, DELETE, UPDATE (viewed) ON synthetic.report_email_links TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT ON synthetic.ticket_signatures TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE ON synthetic.ticket_approvals TO 'test_host'@'127.0.0.1'")
    await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON synthetic.ticket_engineer_signatures TO 'test_host'@'127.0.0.1'")
    for (const t of ['customers', 'tickets', 'service_reports'])
      await admin.query(
        "GRANT SELECT,INSERT,UPDATE,DELETE ON synthetic.?? TO 'test_host'@'127.0.0.1'",
        [t],
      )
    return {
      admin,
      users,
      async close() {
        await admin.query('SHUTDOWN').catch(() => {})
        await admin.end()
        if (processDb.exitCode === null)
          await Promise.race([once(processDb, 'exit'), pause(2200)])
        if (processDb.exitCode === null) processDb.kill()
      },
    }
  } catch (error) {
    processDb.kill()
    throw error
  }
}

export async function inventory(db, feature = false) {
  const rows = async (sql, ...args) => (await db.query(sql, args))[0]
  const tables = await rows(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY name',
  )
  const data = {}
  for (const { name } of tables)
    if (name.startsWith('tc_') === feature) {
      data[name] = [
        await rows('SHOW CREATE TABLE ??', name),
        await rows('SELECT * FROM ??', name),
      ]
    }
  if (!feature)
    for (const query of [
      'SHOW TRIGGERS',
      'SHOW EVENTS',
      'SHOW PROCEDURE STATUS WHERE Db="synthetic"',
      'SHOW FUNCTION STATUS WHERE Db="synthetic"',
    ])
      data[query] = await rows(query)
  return data
}

export async function grantTeamTables(db) {
  for (const [name, grants] of Object.entries({
    tc_lists: 'SELECT,INSERT,UPDATE,DELETE',
    tc_revisions: 'SELECT,INSERT,UPDATE',
    tc_tasks: 'SELECT,INSERT,UPDATE',
    tc_stars: 'SELECT,INSERT,DELETE',
  }))
    await db.query('GRANT ' + grants + " ON synthetic.?? TO 'test_tc'@'127.0.0.1'", [name])
}

function source(path) {
  return readFileSync('../' + path, 'utf8').replaceAll('\r\n', '\n')
}
export async function prepare(dir) {
  const front = join(dir, 'frontend'),
    back = join(dir, 'backend')
  const put = (file, text) => writeFileSync(join(dir, file), text)
  const allowlist = (_, to) =>
    !/(^|[\\/])(aira[^\\/]*|sampleTickets\.js|\.env[^\\/]*)$/i.test(to)
  cpSync('../frontend/src', join(front, 'src'), { recursive: true, filter: allowlist })
  mkdirSync(join(front, 'public'))
  cpSync('../frontend/public/mark.svg', join(front, 'public/mark.svg'))
  cpSync('../frontend/index.html', join(front, 'index.html'))
  cpSync('../backend/products', join(back, 'products'), { recursive: true })
  cpSync('../backend/tc', join(back, 'tc'), { recursive: true, filter: allowlist })
  cpSync('../shared/tc', join(dir, 'shared', 'tc'), { recursive: true, filter: allowlist })
  put('shared/customerKey.mjs', source('shared/customerKey.mjs'))
  put('shared/recordOptions.mjs', source('shared/recordOptions.mjs'))
  put('shared/amc.mjs', source('shared/amc.mjs'))
  for (const file of ['amcContracts.js', 'amcHistory.js', 'amcPdf.js', 'amcTerms.pdf', 'amcCoverage.js', 'amcRenewals.js']) {
    cpSync('../backend/' + file, join(back, file))
  }
  put('shared/quotationPricing.mjs', source('shared/quotationPricing.mjs'))
  put('backend/recordOrder.js', source('backend/recordOrder.js'))
  put('backend/recordVersions.js', source('backend/recordVersions.js'))
  put('backend/recordProtection.js', source('backend/recordProtection.js'))
  put('backend/ticketRequests.js', source('backend/ticketRequests.js'))
  put('backend/search.js', source('backend/search.js'))
  put('backend/queuedReads.js', source('backend/queuedReads.js'))
  put('package.json', '{"type":"module"}')
  put('backend/serviceReports.js', source('backend/serviceReports.js'))
  put('backend/reportSignatures.js', source('backend/reportSignatures.js'))
  put('backend/ticketEngineer.js', source('backend/ticketEngineer.js'))
  mkdirSync(join(back, 'signing'))
  for (const file of ['validation.js', 'snapshot.js', 'mail.js', 'approvalReview.js', 'ticketApproval.js']) {
    put('backend/signing/' + file, source('backend/signing/' + file))
  }
  put('backend/quotationResponse.js', source('backend/quotationResponse.js'))
  put('backend/quotations.js', source('backend/quotations.js'))
  put('backend/quotationLinks.js', source('backend/quotationLinks.js'))
  put('backend/quotationEmail.js', source('backend/quotationEmail.js'))
  put('backend/documentEmail.js', source('backend/documentEmail.js'))
  put('backend/reportEmail.js', source('backend/reportEmail.js'))
  for (const file of ['quotationPdf.js', 'quotationTermsCompact.pdf', 'quotationUpi.jpg']) {
    cpSync('../backend/' + file, join(back, file))
  }
  put('backend/customerLookup.js', source('backend/customerLookup.js'))
  put('backend/readModels.js', source('backend/readModels.js'))
  const require = createRequire(resolve('../backend/package.json'))
  const dependencies = (text) =>
    text.replace(
      /from ['"](mysql2\/promise|express|pdf-lib)['"]/g,
      (_, dep) => "from '" + pathToFileURL(require.resolve(dep)).href + "'",
    )
  for (const file of ['deliveryChallans.js', 'projectChallans.js', 'challanPdf.js', 'newProductTerms.pdf', 'afterServiceTerms.pdf']) {
    cpSync('../backend/' + file, join(back, file))
  }
  put('backend/productReceipts.js', source('backend/productReceipts.js'))
  put('backend/warrantySigning.js', source('backend/warrantySigning.js'))
  cpSync('../backend/warrantyTerms.pdf', join(back, 'warrantyTerms.pdf'))
  cpSync('../backend/productReceiptTerms.pdf', join(back, 'productReceiptTerms.pdf'))
  put('backend/receiptPdf.js', dependencies(source('backend/receiptPdf.js')))
  put('backend/termsPdf.js', dependencies(source('backend/termsPdf.js')))
  put('backend/signing/pdf.js', dependencies(source('backend/signing/pdf.js'))
    .replace("new URL('../../frontend/package.json', import.meta.url)", JSON.stringify(resolve('../frontend/package.json'))))
  put(
    'backend/tc/routes.mjs',
    dependencies(readFileSync(join(back, 'tc/routes.mjs'), 'utf8')),
  )
  // Only in the temporary fixture: inject a private pool, export the listener factory, and replace the environment.
  const server = source('backend/server.js')
  const mount = /const teamPool =[\s\S]+?app\.use\('\/api\/tc', tasksCalendar\(team\)\)/
  const host = server.replace(mount, "app.use('/api/tc', tasksCalendar(staging))")
  const team = server
    .replace(
      /const teamPool =[\s\S]+?const team = taskAccess/,
      'const teamPool = staging.pool\nconst team = taskAccess',
    )
    .replace('port: PORT,', 'port: staging.port,')
    .replace('process.env.TC_ENABLED', 'staging.tcEnabled')
    .replace(/sharedDevelopment: PORT === '3101'[\s\S]+?TC_R2_SHARED_DEV === 'true',/,
      'sharedDevelopment: staging.sharedDevelopment,')
    .replace('r2: process.env.TC_R2_ENABLED,', 'r2: staging.r2, resolveSession: staging.resolveSession,')
  const fixture = (src) =>
    dependencies(
      src
        .replace(
          /const \{ DB_HOST[\s\S]+?const app = express\(\)/,
          'export function createHost(db,staging){\nconst signatures = staging?.signatures\nconst app = express()\napp.locals.sendReceipt = async () => { throw Error("No test outbox") }\napp.locals.reportTransport = async () => { throw Error("No test outbox") }',
        )
        .replace(/await db.query\('SELECT 1'\)\s*const handler =[\s\S]+$/, 'return app\n}'),
    )
  const before = fixture(server.replace(mount, ''))
  for (const src of [before, fixture(team), fixture(host)]) {
    assert.ok(
      src.includes('export function createHost') &&
        !/process\.env|app\.listen|mysql\.createPool/.test(src),
    )
  }
  put('backend/team.mjs', fixture(team))
  put('backend/before.mjs', before)
  put('backend/after.mjs', fixture(host))
  const modules = resolve('../frontend/node_modules').replaceAll('\\', '/')
  const buildShell = (outDir) =>
    build({
      root: front,
      build: { outDir },
      envFile: false,
      configFile: false,
      logLevel: 'error',
      plugins: [react()],
      resolve: {
        alias: [
          'react',
          'react-dom',
          'lucide-react',
          '@fontsource-variable',
          'xlsx',
          'pdfmake',
          'pdf-lib',
          'pdfjs-dist',
          '@fontsource',
        ].map((find) => ({ find, replacement: modules + '/' + find })),
      },
    })
  await buildShell('dist')
  const load = async (name) =>
    (await import(pathToFileURL(join(back, name + '.mjs')))).createHost
  return {
    before: await load('before'),
    after: await load('after'),
    team: await load('team'),
  }
}

// P5-C takes copies only from synthetic test fixtures. Never replace an earlier sample.
export function capturePdf(name, bytes) {
  const directory = process.env.ITECH_TEST_PDFS
  if (!directory) return
  assert.match(name, /^[a-z0-9 -]+$/i)
  writeFileSync(join(directory, name + '.pdf'), new Uint8Array(bytes), { flag: 'wx' })
}

export async function serve(factory, dir, { signing = false, worker = process.env.ITECH_TEST_WORKER === '1' } = {}) {
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  const app = factory(origin)
  const require = createRequire(resolve('../backend/package.json'))
  app.use(require('express').static(join(dir, 'frontend', 'dist')))
  if (worker) {
    const { serveWorker } = await import('./localWorker.mjs')
    return serveWorker(app, origin, signing)
  }
  const server = app.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

export async function stage(run, { connectionLimit = 10 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tc-isolated-'))
  const resources = []
  const hold = (r) => {
    resources.unshift(r)
    return r
  }
  try {
    const host = await prepare(dir)
    const databaseInstance = hold(await database(dir))
    const { admin, users } = databaseInstance
    const hostPool = mysql.createPool({ ...users.test_host, connectionLimit })
    const featurePool = mysql.createPool({ ...users.test_tc, connectionLimit })
    hold({ close: () => Promise.all([hostPool.end(), featurePool.end()]) })
    await run({
      host,
      admin,
      hostPool,
      featurePool,
      serve: async (app, options) => hold(await serve(app, dir, options)),
    })
  } finally {
    for (const item of resources) await item.close()
    assert.ok(normalize(dir).startsWith(join(tmpdir(), 'tc-isolated-')))
    rmSync(dir, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 })
    console.log('Staging directory removed')
  }
}
