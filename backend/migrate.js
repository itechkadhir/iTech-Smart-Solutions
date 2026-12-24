import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { grantProducts, migrateProducts } from './products/migration.js'

const version = '20261224-quotation-search-v4'
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const schema = read('./schema.sql')
const quotations = read('./quotations.sql')
const links = read('./signing/approvalLinks.sql')
const reportLinks = read('./signing/reportLinks.sql')
const inputs = [schema, quotations, links, reportLinks, ...['schema.sql', 'migration.js', 'catalog.json', 'hsn.sql', 'hsn.json']
  .map(name => read('./products/' + name))]
const checksum = createHash('sha256').update(JSON.stringify(inputs)).digest('hex')

async function verify(db) {
  await db.query('SELECT ticketId, tokenHash, reportVersion, ticketGeneration, reviewHash, deadline, viewed FROM report_email_links LIMIT 0')
  await db.query('SELECT ticketId, tokenHash, ticketVersion, ticketGeneration, reviewHash, deadline, viewed FROM ticket_email_links LIMIT 0')
  const [[search]] = await db.query(
    "SHOW FULL COLUMNS FROM quotations WHERE Field = 'productSearch'")
  if (search?.Extra !== 'STORED GENERATED' || search.Collation !== 'utf8mb4_bin') {
    throw Error('Quotation search column mismatch')
  }
  await db.query('SELECT id, requestId, name, mobile, email, address, subject, reference, validUntil, products, totalPaise, createdAt FROM quotations LIMIT 0')
  await db.query(`SELECT t.createRequestId, t.createPayloadHash, t.editVersion, t.legacyDisputed, t.approximateServiceCharge,
      t.advanceAmount, s.creationKey, s.originalSummary, r.updatedAt, c.serial, p.categoryType, m.classificationCode
    FROM tickets t, ticket_signatures s, service_reports r, customers c,
      product_categories p, product_types m, ticket_products l, ticket_product_serials n LIMIT 0`)
  const [indexes] = await db.query(`
    SELECT INDEX_NAME AS name, NON_UNIQUE AS multiple,
      GROUP_CONCAT(CONCAT(COLUMN_NAME, ':', COLLATION) ORDER BY SEQ_IN_INDEX) AS columnsUsed
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND
      ((TABLE_NAME = 'tickets' AND INDEX_NAME IN ('ix_ticket_date', 'ix_ticket_customer', 'ix_ticket_dashboard', 'uq_ticket_request'))
        OR (TABLE_NAME = 'ticket_signatures' AND INDEX_NAME = 'uq_ticket_creation'))
    GROUP BY INDEX_NAME, NON_UNIQUE`)
  const expected = {
    ix_ticket_dashboard: 'status:A,date:A',
    ix_ticket_date: 'date:D,createdAt:D,id:A',
    ix_ticket_customer: 'customer:A,date:D,createdAt:D,id:A',
    uq_ticket_request: 'createRequestId:A',
    uq_ticket_creation: 'creationKey:A',
  }
  if (indexes.length !== Object.keys(expected).length || indexes.some(row => row.columnsUsed !== expected[row.name] ||
    (row.name.startsWith('uq_') && row.multiple))) {
    throw Error('Unexpected ticket index definition')
  }
}

async function migrateCustomerType(db, table) {
  const [columns] = await db.query("SHOW COLUMNS FROM ?? WHERE Field = 'type'", [table])
  if (columns[0].Type === "enum('Company')") {
    await db.query("ALTER TABLE ?? MODIFY COLUMN type ENUM('Company','Individual') NOT NULL DEFAULT 'Company'", [table])
  }
}

// DDL commits independently on MariaDB. Keep a durable checkpoint and only replay
// idempotent operations, including after an interrupted setup.
export async function migrateService(db) {
  const [[info]] = await db.query('SELECT DATABASE() AS db, VERSION() AS engine, @@default_storage_engine AS storage')
  if (!['synthetic', 'itech_service'].includes(info.db) || !/^10\.11\.\d+-MariaDB/.test(info.engine) ||
      info.storage !== 'InnoDB') throw Error('Expected a verified MariaDB 10.11 InnoDB target')
  const key = 'itech.setup.' + info.db
  const [[lock]] = await db.execute('SELECT GET_LOCK(?, 5) AS held', [key])
  if (lock.held !== 1) throw Error('A database setup is already running')
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS itech_schema_releases (
      version VARCHAR(40) PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      phase VARCHAR(24) NOT NULL,
      updatedAt TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
    ) ENGINE=InnoDB COMMENT='itech.service.setup.v1'`)
    const [[owner]] = await db.query(`SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='itech_schema_releases'`)
    if (owner?.marker !== 'itech.service.setup.v1') throw Error('Schema ledger name collision')
    const [[last]] = await db.query('SELECT version, checksum FROM itech_schema_releases ORDER BY version DESC LIMIT 1')
    if (last && (last.version > version || (last.version === version && last.checksum !== checksum))) {
      throw Error('Migration checksum or version mismatch')
    }
    const [[existing]] = await db.query(`SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='quotations'`)
    if (existing && existing.marker !== 'itech.quotations.v1') throw Error('Quotation table name collision')
    const [[linkTable]] = await db.query(`SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_email_links'`)
    if (linkTable && linkTable.marker !== 'itech.ticket-email-links.v1') throw Error('Ticket link table name collision')
    const [[reportTable]] = await db.query(`SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='report_email_links'`)
    if (reportTable && reportTable.marker !== 'itech.report-email-links.v1') throw Error('Report link table name collision')
    if (last?.version !== version) {
      await db.execute('INSERT INTO itech_schema_releases (version, checksum, phase) VALUES (?, ?, ?)',
        [version, checksum, 'started'])
    }
    const checkpoint = phase => db.execute(
      'UPDATE itech_schema_releases SET phase = ? WHERE version = ?', [phase, version])
    for (const sql of schema.split(';')) if (sql.trim()) await db.query(sql)
    await migrateCustomerType(db, 'customers')
    await migrateCustomerType(db, 'tickets')
    await checkpoint('core')
    const unmatched = await migrateProducts(db)
    await checkpoint('products')
    for (const sql of quotations.split(';')) if (sql.trim()) await db.query(sql)
    await db.query(links)
    await db.query(reportLinks)
    await verify(db)
    await checkpoint('verified')
    return unmatched
  } finally {
    await db.execute('SELECT RELEASE_LOCK(?)', [key])
  }
}

export async function grantService(db, database, user) {
  for (const [table, grants] of [
    ['tickets', 'SELECT, INSERT, UPDATE, DELETE'],
    ['ticket_signatures', 'SELECT, INSERT'],
    ['ticket_email_links', 'SELECT, INSERT, DELETE'],
    ['ticket_email_links', 'UPDATE (viewed)'],
    ['report_email_links', 'SELECT, INSERT, DELETE'],
    ['report_email_links', 'UPDATE (viewed)'],
    ['quotations', 'SELECT, INSERT, DELETE'],
    ['quotations', 'UPDATE (name, mobile, email, address, subject, reference, validUntil, products, totalPaise)'],
    ['service_reports', 'SELECT, INSERT, UPDATE'],
    ['customers', 'SELECT, INSERT, DELETE'],
    ['customers', 'UPDATE (name, contact, mobile, email, gst, address, hiddenFromHistory, type)'],
  ]) {
    await db.query("GRANT " + grants + " ON ??.?? TO ?@'127.0.0.1'", [database, table, user])
  }
  await grantProducts(db, database, user)
}
