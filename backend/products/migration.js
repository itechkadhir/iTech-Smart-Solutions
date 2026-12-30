import { readFileSync } from 'node:fs'
import { checkCatalog } from './upgrade.mjs'

const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const catalog = JSON.parse(file('./catalog.json'))

async function seed(db) {
  const [rows] = await db.query('SELECT seedName FROM products')
  const seeded = new Set(rows.map(row => row.seedName))
  const products = catalog
    .map(({ name }, index) => [name, name, '', index + 1])
    .filter(row => !seeded.has(row[1]))
  if (products.length) {
    await db.query(
      'INSERT INTO products (name, seedName, description, displayOrder) VALUES ?',
      [products],
    )
  }
}

const codes = new Map(Object.entries(JSON.parse(file('./hsn.json'))))

export async function importProductCodes(db) {
  const [rows] = await db.query(`
    SELECT p.id, p.seedName FROM products p
    WHERE BINARY p.seedName = BINARY p.name AND p.deletedAt IS NULL
      AND p.classificationCode IS NULL AND p.classificationType IS NULL
      AND p.classificationUpdatedAt IS NULL
    FOR UPDATE
  `)
  let updated = 0
  for (const { id, seedName } of rows) {
    const code = codes.get(seedName)
    if (!code) continue
    if (typeof code !== 'string' || !/^(?:\d{4}|\d{6}|\d{8})$/.test(code)) {
      throw new Error('Review the supplied code for ' + seedName)
    }
    // The workbook places 997331 in the HSN column, but its type needs confirmation.
    const type = code === '997331' ? null : 'HSN'
    const [result] = await db.execute(
      `UPDATE products SET classificationCode = ?, classificationType = ?,
        classificationUpdatedAt = CURRENT_TIMESTAMP(6), updatedAt = updatedAt
       WHERE id = ? AND seedName = ? AND classificationUpdatedAt IS NULL
         AND classificationCode IS NULL AND classificationType IS NULL`,
      [code, type, id, seedName],
    )
    updated += result.affectedRows
  }
  return updated
}

// Share the catalog layout and department key without copying product rows or
// making services eligible for product selection in existing documents.
export async function createServiceCatalog(db) {
  await db.query('CREATE TABLE IF NOT EXISTS service_catalog LIKE products')
}

export async function grantServices(db, database, account) {
  await db.query("GRANT SELECT, INSERT, UPDATE ON ??.service_catalog TO ?@'127.0.0.1'", [database, account])
}

// Both tabs use the same page order. Include id before the extra search
// columns so equal names retain their original order across page boundaries.
export async function ensureCatalogSearchIndexes(db) {
  for (const table of ['products', 'service_catalog']) {
    await db.query(`ALTER TABLE ?? ADD INDEX IF NOT EXISTS catalog_page
      (deletedAt, displayOrder, name, id, classificationCode, department),
      ALGORITHM=INPLACE, LOCK=NONE`, [table])
  }
}

export async function migrateProducts(db) {
  await checkCatalog(db)
  for (const sql of file('./schema.sql').split(';')) {
    if (sql.trim()) await db.query(sql)
  }
  await db.query(file('./hsn.sql'))
  await db.query(file('./departments.sql'))
  await createServiceCatalog(db)
  await db.query(file('./brand.sql'))
  await ensureCatalogSearchIndexes(db)
  await db.beginTransaction()
  try {
    await seed(db)
    await importProductCodes(db)
    // Only an unambiguous match may link a historical name to a master record.
    await db.query(`
      INSERT INTO ticket_products
        (ticketId, lineNo, productId, product, brand, model, problem)
      SELECT t.id, 1, p.id, t.product, t.brand, t.model, ''
      FROM tickets t
      LEFT JOIN (
        SELECT LOWER(name) AS label, MIN(id) AS id FROM products
        WHERE deletedAt IS NULL
        GROUP BY LOWER(name) HAVING COUNT(*) = 1
      ) m ON BINARY m.label = BINARY LOWER(TRIM(t.product))
      LEFT JOIN products p ON p.id = m.id
      WHERE (t.product <> '' OR t.brand <> '' OR t.model <> '')
        AND NOT EXISTS (SELECT 1 FROM ticket_products l WHERE l.ticketId = t.id)
    `)
    const [unmatched] = await db.query(`
      SELECT product, COUNT(*) AS tickets FROM ticket_products
      WHERE productId IS NULL GROUP BY product ORDER BY product
    `)
    await db.commit()
    return unmatched
  } catch (error) {
    await db.rollback()
    throw error
  }
}

export async function grantProducts(db, database, account) {
  await grantServices(db, database, account)
  await db.query("GRANT SELECT, INSERT, UPDATE ON ??.products TO ?@'127.0.0.1'", [
    database, account,
  ])
  for (const table of ['ticket_products', 'ticket_product_serials']) {
    await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ??.?? TO ?@'127.0.0.1'", [
      database,
      table,
      account,
    ])
  }
}
