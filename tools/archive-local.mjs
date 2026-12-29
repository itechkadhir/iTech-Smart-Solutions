// Local maintenance only. There is no staff or public HTTP restore endpoint.
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import mysql from '../backend/node_modules/mysql2/promise.js'
import { digest } from './verify-backup.mjs'
import { grantQuotationLinks, migrateQuotationLinks } from '../backend/quotationLinkMigration.js'

const [operation, kind, key] = process.argv.slice(2)
const folder = 'D:/iTech-Local-Safety'
const config = parseEnv(readFileSync(new URL('../backend/.env', import.meta.url), 'utf8'))
if (config.DB_HOST !== '127.0.0.1' || config.DB_PORT !== '3306' ||
    config.DB_NAME !== 'itech_service' || config.DB_USER !== 'itech_app') {
  throw Error('Local iTech connection required.')
}

async function upgrade(db) {
  if (!/^itech_service-\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.sql$/.test(kind)) {
    throw Error('Supply the verified local BackupNow SQL filename.')
  }
  const manifest = JSON.parse(readFileSync(join(folder, kind + '.verified.json'), 'utf8'))
  const age = Date.now() - Date.parse(manifest.timestamp)
  if (!(age >= 0 && age < 3600000) || manifest.file !== kind ||
      !Number.isInteger(manifest.counts?.tickets) || !Number.isInteger(manifest.counts?.customers) ||
      manifest.sha256 !== await digest(join(folder, kind))) throw Error('Fresh verified backup required.')

  const [account] = await db.query("SELECT 1 FROM mysql.user WHERE User='itech_app' AND Host='127.0.0.1'")
  if (!account.length) throw Error('Expected local application account.')
  await db.query('SET SESSION lock_wait_timeout=5')
  if (operation === 'install-quotation-links') {
    await migrateQuotationLinks(db)
    await grantQuotationLinks(db, config.DB_NAME, config.DB_USER)
    const [[counts]] = await db.query(`SELECT COUNT(*) AS processed, COUNT(ticketKey) AS linked
       FROM quotation_ticket_links`)
    console.log('Quotation link metadata ready.', counts)
    return
  }
  if (operation === 'install-approvals') {
    // Reuse the same additive statements as a clean install. Limit this operation
    // to the three approval changes, with no rebuilds or writes to existing rows.
    const sql = readFileSync(new URL('../backend/schema.sql', import.meta.url), 'utf8')
    const upgrades = sql.split(';').map(statement => statement.trim()).filter(statement =>
      /^ALTER TABLE (tickets|ticket_signatures|ticket_approvals)\s+ADD COLUMN IF NOT EXISTS (approvalRevision|contentHash|acknowledgement)\b/.test(statement))
    if (upgrades.length !== 3) throw Error('Approval schema statements not found.')
    for (const statement of upgrades) await db.query(statement + ', ALGORITHM=INSTANT, LOCK=NONE')
    console.log('Local approval fields ready. No signature or ticket data rewritten.')
    return
  }
  for (const table of ['customers', 'tickets']) {
    const [existing] = await db.query("SHOW COLUMNS FROM ?? WHERE Field='archivedAt'", [table])
    if (!existing.length) {
      await db.query('ALTER TABLE ?? ADD COLUMN archivedAt DATETIME(6) NULL, ALGORITHM=INSTANT, LOCK=NONE', [table])
    } else if (existing[0].Type !== 'datetime(6)' || existing[0].Null !== 'YES') {
      throw Error('Archive column conflict on ' + table)
    }
  }
  await db.query("GRANT UPDATE (archivedAt) ON itech_service.customers TO 'itech_app'@'127.0.0.1'")
  console.log('Local archive fields ready. No record archived.')
}

async function main() {
  const installing = ['install', 'install-approvals', 'install-quotation-links'].includes(operation)
  const db = await mysql.createConnection({
    host: '127.0.0.1', port: 3306, database: 'itech_service', dateStrings: true,
    user: installing ? 'root' : config.DB_USER,
    password: installing ? config.MYSQL_ADMIN_PASSWORD ?? '' : config.DB_PASSWORD,
  })
  try {
    const [[server]] = await db.query('SELECT @@datadir AS dir, @@port AS port')
    if (server.port !== 3306 || realpathSync(server.dir) !== realpathSync('C:/xampp/mysql/data')) {
      throw Error('Unexpected database path.')
    }
    if (installing) return await upgrade(db)
    const customer = kind === 'customer'
    const table = customer ? 'customers' : 'tickets'
    const field = customer ? 'serial' : 'id'
    if (!['ticket', 'customer'].includes(kind)) throw Error('Specify ticket or customer.')
    if (operation === 'list') {
      const [rows] = await db.query(
        'SELECT ??, archivedAt FROM ?? WHERE archivedAt IS NOT NULL ORDER BY archivedAt DESC', [field, table],
      )
      console.table(rows)
      return
    }
    if (operation !== 'restore' || !key || (customer && !/^[1-9]\d{0,9}$/.test(key))) {
      throw Error('Specify list or restore with an exact ticket number or customer serial.')
    }
    const [result] = await db.query(
      'UPDATE ?? SET archivedAt=NULL WHERE BINARY ??=BINARY ? AND archivedAt IS NOT NULL', [table, field, key],
    )
    if (result.affectedRows !== 1) throw Error('No matching archived record.')
    console.log('Restored one ' + kind + '.')
  } finally {
    await db.end()
  }
}

main().catch(error => {
  console.error(error.code || error.message)
  process.exitCode = 1
})
