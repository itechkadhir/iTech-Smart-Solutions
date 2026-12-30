import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import mysql from 'mysql2/promise'
import { installTicketSubmissions } from './ticketSubmissionMigration.js'
import { grantQuotationLinks, migrateQuotationLinks } from './quotationLinkMigration.js'
import { grantProducts, migrateProducts } from './products/migration.js'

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

async function migrateCustomerType(table) {
  const [columns] = await db.query("SHOW COLUMNS FROM ?? WHERE Field = 'type'", [table])
  if (columns[0].Type !== "enum('Company')") return
  await db.query(
    "ALTER TABLE ?? MODIFY COLUMN type ENUM('Company','Individual') NOT NULL DEFAULT 'Company'",
    [table],
  )
}

try {
  await db.query('CREATE DATABASE IF NOT EXISTS itech_service CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
  await db.query('USE itech_service')
  await db.query(readFileSync('quotationSchema.sql', 'utf8'))
  for (const sql of readFileSync('schema.sql', 'utf8').split(';')) {
    if (sql.trim()) await db.query(sql)
  }
  await migrateCustomerType('customers')
  await migrateCustomerType('tickets')
  await migrateQuotationLinks(db)
  const unmatched = await migrateProducts(db)
  if (unmatched.length) {
    console.warn('Historical product names retained for review. See ticket_products WHERE productId IS NULL.')
  }
  await db.query("CREATE USER IF NOT EXISTS 'itech_app'@'127.0.0.1' IDENTIFIED BY ?", [DB_PASSWORD])
  await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON itech_service.tickets TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.ticket_sequences TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.amc_sequences TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.amc_contracts TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.delivery_challan_sequences TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.delivery_challans TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.project_delivery_challans TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.product_receipt_sequences TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.product_receipts TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT ON itech_service.ticket_signatures TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.ticket_approvals TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON itech_service.ticket_engineer_signatures TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.quotation_records TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, DELETE, UPDATE (viewed) ON itech_service.report_email_links TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, UPDATE ON itech_service.service_reports TO 'itech_app'@'127.0.0.1'")
  await db.query("GRANT SELECT, INSERT, DELETE ON itech_service.customers TO 'itech_app'@'127.0.0.1'")
  await db.query(`
    GRANT UPDATE (name, contact, mobile, email, gst, address, hiddenFromHistory, type, archivedAt)
    ON itech_service.customers TO 'itech_app'@'127.0.0.1'
  `)
  await grantProducts(db, DB_NAME, DB_USER)
  await grantQuotationLinks(db, DB_NAME, DB_USER)
  await installTicketSubmissions(db, DB_NAME, DB_USER)
  console.log('Local database and tables ready.')
} catch (error) {
  console.error('Database setup failed:', error.code)
  process.exitCode = 1
} finally {
  await db.end()
}
