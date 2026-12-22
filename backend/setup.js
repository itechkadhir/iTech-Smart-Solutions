import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import mysql from 'mysql2/promise'
import { grantService, migrateService } from './migrate.js'

if (process.env.NODE_ENV === 'test' || process.env.ITECH_ISOLATED_TEST === '1') {
  throw Error('Operational setup is disabled in tests.')
}
if (!existsSync('.env')) {
  const template = readFileSync('.env.example', 'utf8')
  const secret = randomBytes(32).toString('hex')
  writeFileSync('.env', template.replace('replace_with_generated_password', secret), { flag: 'wx', mode: 0o600 })
}
process.loadEnvFile('.env')
const { DB_HOST, DB_PORT, DB_USER, DB_NAME, DB_PASSWORD, MYSQL_ADMIN_PASSWORD } = process.env
if (DB_HOST !== '127.0.0.1' || DB_NAME !== 'itech_service' || DB_USER !== 'itech_app' || !/^[a-f0-9]{64}$/.test(DB_PASSWORD)) {
  throw new Error('Expected local XAMPP settings and a generated 64-character hexadecimal password.')
}

const db = await mysql.createConnection({
  host: DB_HOST, port: Number(DB_PORT), user: 'root', password: MYSQL_ADMIN_PASSWORD ?? '',
})

try {
  await db.query('CREATE DATABASE IF NOT EXISTS itech_service CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
  await db.query('USE itech_service')
  const unmatched = await migrateService(db)
  if (unmatched.length) {
    console.warn('Historical product names retained for review. See ticket_products WHERE productId IS NULL.')
  }
  await db.query("CREATE USER IF NOT EXISTS 'itech_app'@'127.0.0.1' IDENTIFIED BY ?", [DB_PASSWORD])
  await grantService(db, DB_NAME, DB_USER)
  console.log('Local database and tables ready.')
} catch (error) {
  console.error('Database setup failed:', error.code ?? 'Check engine, migration version, ledger and schema.')
  process.exitCode = 1
} finally {
  await db.end()
}
