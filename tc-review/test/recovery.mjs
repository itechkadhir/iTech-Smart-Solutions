import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'

const dir = mkdtempSync(join(tmpdir(), 'tc-isolated-recovery-'))
const db = await database(dir)
try {
  const { admin } = db
  const [[row]] = await admin.query('SELECT DATABASE() AS db, @@port AS port')
  assert.equal(row.db, 'synthetic')
  assert.notEqual(Number(row.port), 3306)
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  await admin.query("INSERT INTO tc_revisions VALUES ('test', 'user', 1)")
  await admin.query("INSERT INTO tc_lists VALUES ('test', 'user', 'L', 1, 'List')")
  await admin.query("INSERT INTO tc_tasks VALUES ('test', 'user', 'task', 'L', 1, '{}')")
  await admin.query("INSERT INTO tc_stars VALUES ('test', 'user', 'actor', 'task')")
  await admin.query(`INSERT INTO customers
    (customer, name, contact, mobile, whatsapp, email, address)
    VALUES ('demo', 'Fixture', '', '', '', '', 'Sample')`)
  await admin.query(`INSERT INTO tickets
    (id, customer, name, contact, mobile, email, address, department, priority, requestType,
     product, brand, model, issue, date)
    VALUES ('job', 'demo', 'Fixture', '', '', '', '', 'IT', 'Normal', 'Project',
            'Monitor', '', '', 'Test', NOW())`)
  await admin.query(`INSERT INTO service_reports (ticketId, details)
    VALUES ('job', '{"rating":5}')`)
  await admin.query(`INSERT INTO ticket_signatures
    (ticketId, strokes, signedAt, consentVersion, customerHash, summaryHash, creationKey)
    VALUES ('job', '[]', NOW(), 2, ?, ?, ?)`, [randomBytes(32), randomBytes(32), randomBytes(32)])
  await admin.query(`INSERT INTO ticket_products
    (ticketId, lineNo, categoryName, product, brand, model, problem)
    VALUES ('job', 1, '', 'Monitor', '', '', '')`)
  await admin.query("INSERT INTO ticket_product_serials VALUES (1, 1, 'demo')")
  await admin.query(`INSERT INTO quotations
    (requestId, name, mobile, email, address, products, totalPaise)
    SELECT UUID(), 'Test buyer', '', '', '', JSON_ARRAY(JSON_OBJECT(
      'productId', id, 'name', name, 'quantity', 2, 'price', '500',
      'inclusive', JSON_EXTRACT('false', '$'), 'sgst', 9, 'cgst', 9)), 118000
    FROM product_types WHERE name = 'Laptop' LIMIT 1`)
  // Cover both pending-link tables without creating a real signing URL or sending mail.
  await admin.query(`INSERT INTO tickets
    (id, customer, name, contact, mobile, email, address, department, priority, requestType,
     product, brand, model, issue, date, editVersion)
    VALUES ('pending', 'demo', 'Fixture', '', '', '', '', 'IT', 'Normal', 'Service request',
            '', '', '', 'Test', NOW(), ?)`, ['a'.repeat(32)])
  const deadline = Date.now() + 3600000
  await admin.query(`INSERT INTO ticket_email_links
    (ticketId, tokenHash, ticketVersion, ticketGeneration, reviewHash, deadline)
    VALUES ('pending', ?, ?, ?, ?, ?)`,
    [randomBytes(32), 'a'.repeat(32), 'b'.repeat(64), randomBytes(32), deadline])
  await admin.query(`INSERT INTO report_email_links
    (ticketId, tokenHash, reportVersion, ticketGeneration, reviewHash, deadline)
    VALUES ('job', ?, ?, ?, ?, ?)`,
    [randomBytes(32), 'c'.repeat(64), 'd'.repeat(64), randomBytes(32), deadline])
  const target = 'itech_restore_lab'
  await admin.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [target])
  const key = join(dir, 'key')
  const file = join(dir, 'backup')
  const config = join(dir, 'client.ini')
  const password = randomBytes(20).toString('hex')
  await admin.query("CREATE USER 'drill'@'127.0.0.1' IDENTIFIED BY ?", [password])
  await admin.query("GRANT SELECT, TRIGGER ON synthetic.* TO 'drill'@'127.0.0.1'")
  await admin.query("GRANT CREATE, INSERT, SELECT, ALTER, INDEX, REFERENCES ON itech_restore_lab.* TO 'drill'@'127.0.0.1'")
  writeFileSync(config, '[client]\nuser=drill\npassword=' + password + '\n', { mode: 0o600 })
  writeFileSync(key, randomBytes(32), { mode: 0o600 })
  const run = (mode, schema = 'synthetic', path = file) =>
    execFileSync(process.execPath, [
      '../backend/ops/recovery.mjs', mode, path, key, config, String(row.port), schema,
    ], { windowsHide: true, stdio: 'pipe', timeout: 30000, env: { SystemRoot: process.env.SystemRoot } })
  run('backup')
  run('verify')
  assert.throws(() => run('backup'))
  assert.throws(() => run('restore-test'))
  const damaged = readFileSync(file)
  damaged[50] ^= 1
  writeFileSync(file + '.bad', damaged)
  assert.throws(() => run('restore-test', target, file + '.bad'))
  assert.equal((await admin.query('SHOW TABLES FROM ??', [target]))[0].length, 0)
  run('restore-test', target)
  assert.throws(() => run('restore-test', target))
  const [tables] = await admin.query('SHOW TABLES')
  assert.equal((await admin.query('SHOW TABLES FROM ??', [target]))[0].length, tables.length)
  for (const item of tables) {
    const name = Object.values(item)[0]
    assert.match(name, /^[a-z_]+$/)
    const [checks] = await admin.query('CHECKSUM TABLE synthetic.' + name + ', ' + target + '.' + name)
    assert.notEqual(checks[0].Checksum, null)
    assert.equal(checks[0].Checksum, checks[1].Checksum, name)
    assert.ok((await admin.query('SELECT COUNT(*) n FROM ??', [target + '.' + name]))[0][0].n)
  }
  console.log('PASS encrypted backup and isolated restore, all populated tables matched:', tables.length)
  console.log('PASS refused overwrite, wrong target and corrupted archive before import')
} finally {
  await db.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
