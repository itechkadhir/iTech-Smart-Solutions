import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
  unlinkSync,
  closeSync,
  openSync,
  readSync,
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import mysql from '../backend/node_modules/mysql2/promise.js'
import { apiTarget, localApi } from '../frontend/apiTarget.mjs'
import { digest, run, verifyBackup } from './verify-backup.mjs'

const folder = 'D:/iTech-Local-Safety'
const data = 'C:/xampp/mysql/data'
const database = 'itech_service'
const today = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short' }).format(new Date())
const timestamp = new Date().toISOString()
const log = (message) => appendFileSync(join(folder, 'safety.log'), timestamp + ' ' + message + '\n')
const action = process.argv[2]
const mandatory = [
  'tickets',
  'customers',
  'products',
  'ticket_signatures',
  'service_reports',
  'quotation_records',
]
const report = join(folder, 'status.json')

function monitor() {
  const file = join(data, 'mysql_error.log')
  const cursor = join(folder, 'log-offset.json')
  const meta = statSync(file)
  const last = existsSync(cursor) ? JSON.parse(readFileSync(cursor)) : {}
  const offset = last.birth === meta.birthtimeMs && last.offset <= meta.size ? last.offset : 0
  const text = Buffer.alloc(Math.min(meta.size - offset, 4 * 1024 * 1024))
  const fd = openSync(file, 'r')
  let bytes
  try {
    bytes = readSync(fd, text, 0, text.length, offset)
  } finally {
    closeSync(fd)
  }
  const lines = text.subarray(0, bytes).toString().split(/\r?\n/)
  const events = []
  for (const line of lines) {
    const flag = /Cannot find checkpoint|Aria recovery failed/i.test(line)
      ? 'Aria recovery failure'
      : /Starting crash recovery/i.test(line)
        ? 'InnoDB crash recovery'
        : /disk full|no space left|write error/i.test(line)
          ? 'Storage error'
          : /\[ERROR\]/i.test(line)
            ? 'Database error'
            : null
    if (flag) events.push((line.match(/^\d{4}-\d\d-\d\d [\d:]+/)?.[0] ?? '') + ' ' + flag)
  }
  if (events.length)
    log(
      (last.birth ? 'ALERT ' : 'Historical ') +
        events.length +
        ' events: ' +
        events.slice(-5).join(', '),
    )
  writeFileSync(cursor + '.tmp', JSON.stringify({ birth: meta.birthtimeMs, offset: offset + bytes }))
  renameSync(cursor + '.tmp', cursor)
  return last.birth ? events.length : 0
}

async function backup(tables, collation) {
  const file = 'itech_service-' + today + '-' + randomUUID() + '.sql'
  const manifest = join(folder, (action === 'backup-now' ? file : today) + '.verified.json')
  if (action !== 'backup-now' && existsSync(manifest)) {
    try {
      const saved = JSON.parse(readFileSync(manifest))
      const path = join(folder, saved.file)
      const inventory = Object.keys(saved.counts ?? {})
      if (inventory.length === tables.length && tables.every(name => inventory.includes(name)) &&
          existsSync(path) && (await digest(path)) === saved.sha256) return saved.file
    } catch {
      // A damaged daily manifest must not prevent a fresh verified backup.
    }
    log('ALERT verified backup missing, changed or missing tables, creating another copy')
  }
  const pending = join(folder, file + '.partial')
  try {
    await run('mariadb-dump', [
      '--no-defaults',
      '--protocol=TCP',
      '--host=127.0.0.1',
      '--port=3306',
      '--user=root',
      '--single-transaction',
      '--quick',
      '--hex-blob',
      '--skip-extended-insert',
      '--skip-lock-tables',
      '--skip-add-drop-table',
      '--routines',
      '--events',
      '--triggers',
      '--default-character-set=utf8mb4',
      '--result-file=' + pending,
      database,
    ])
    const sha256 = await digest(pending)
    const counts = await verifyBackup(pending, folder, tables, collation)
    if (sha256 !== (await digest(pending))) throw Error('Backup changed during verification')
    renameSync(pending, join(folder, file))
    writeFileSync(manifest + '.tmp', JSON.stringify({ timestamp, file, sha256, counts }, null, 2))
    renameSync(manifest + '.tmp', manifest)
    log('Verified restore of ' + tables.length + ' tables from ' + file)
    return file
  } finally {
    if (existsSync(pending)) unlinkSync(pending)
  }
}

async function main() {
  if (action === 'target') {
    if (apiTarget('development') !== localApi)
      throw Error('Local launcher requires the local API target')
    return
  }
  const watch = action === 'watch'
  let errors = 0
  if (watch) {
    try {
      errors = monitor()
    } catch (error) {
      // A rotated or temporarily unreadable log must not interrupt database backups.
      log('ALERT database log unavailable: ' + (error.code || error.name))
      errors++
    }
  }
  if (watch && process.argv[3] === 'offline') {
    log('ALERT database offline while monitoring')
    writeFileSync(report, JSON.stringify({ timestamp, state: 'Database offline', errors }))
    return
  }
  const db = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: '',
    database,
    connectTimeout: 4000,
  })
  try {
    const [[server]] = await db.query(
      'SELECT @@datadir AS path, @@port AS port, @@collation_database AS collation',
    )
    if (server.port !== 3306 || realpathSync(server.path) !== realpathSync(data))
      throw Error('Unexpected database')
    if (action !== 'shutdown' && process.argv[3]) {
      const [[{ pidFile }]] = await db.query('SELECT @@pid_file AS pidFile')
      if (Number(process.argv[3]) !== Number(readFileSync(pidFile, 'utf8').trim()))
        throw Error('Database listener changed')
    }
    if (action === 'check' || watch) {
      const [engines] = await db.query(
        "SELECT ENGINE FROM information_schema.ENGINES WHERE ENGINE IN ('Aria','InnoDB') AND SUPPORT IN ('YES','DEFAULT')",
      )
      if (engines.length !== 2) throw Error('Aria or InnoDB is unavailable')
      await db.query('SELECT 1 FROM mysql.plugin LIMIT 1')
    }
    const [rows] = await db.query(
      'SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()',
    )
    const tables = rows.map((row) => row.name)
    if (mandatory.some((name) => !tables.includes(name))) throw Error('Required tables missing')
    for (const name of mandatory) await db.query('SELECT 1 FROM ?? LIMIT 1', [name])
    if (action === 'shutdown') {
      const owner = JSON.parse(
        readFileSync(join(folder, 'database-owner.json'), 'utf8').replace(/^\uFEFF/, ''),
      )
      const [[{ pidFile }]] = await db.query('SELECT @@pid_file AS pidFile')
      if (
        Number(process.argv[3]) !== owner.Id ||
        Number(readFileSync(pidFile, 'utf8').trim()) !== owner.Id
      )
        throw Error('Database ownership mismatch')
      const [[{ others }]] = await db.query(
        'SELECT COUNT(*) AS others FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND COMMAND <> "Daemon"',
      )
      if (others) throw Error('Other database sessions are open. MariaDB left running.')
      await db.query('SHUTDOWN')
      return
    }
    if (watch || action === 'backup' || action === 'backup-now') {
      if (rows.some((row) => row.engine !== 'InnoDB'))
        throw Error('Backup requires review of non-InnoDB tables')
      const file = await backup(tables, server.collation)
      writeFileSync(
        report,
        JSON.stringify({ timestamp, state: 'Online', errors, verifiedBackup: file }, null, 2),
      )
      console.log('Verified backup:', file)
    }
  } finally {
    await db.end()
  }
}
main().catch((error) => {
  const message = error.code || error.message
  if (action !== 'target') {
    log('ALERT ' + action + ' ' + message)
    writeFileSync(report, JSON.stringify({ timestamp, state: 'Check failed', message }))
  }
  console.error(message)
  process.exitCode = 1
})
