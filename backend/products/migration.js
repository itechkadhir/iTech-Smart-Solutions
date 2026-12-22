import { readFileSync } from 'node:fs'

const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const catalog = Object.entries(JSON.parse(file('./catalog.json')))

// Stable seed keys keep renames, moves, display order and inactive flags intact on reruns.
async function seed(db) {
  const [existing] = await db.query('SELECT seedName FROM product_categories')
  const known = new Set(existing.map((row) => row.seedName))
  const categories = catalog
    .map(([name], index) => [
      name, name, '', index + 1, name === 'Software & Licenses' ? 'Software' : 'Hardware',
    ])
    .filter(([name]) => !known.has(name))
  if (categories.length) {
    await db.query(
      'INSERT INTO product_categories (name, seedName, description, displayOrder, categoryType) VALUES ?',
      [categories],
    )
  }

  const [rows] = await db.query('SELECT id, seedName FROM product_categories')
  const ids = new Map(rows.map((row) => [row.seedName, row.id]))
  const [types] = await db.query('SELECT seedName FROM product_types')
  const seeded = new Set(types.map((row) => row.seedName))
  const products = catalog
    .flatMap(([category, names]) =>
      names.map((name, index) => [ids.get(category), name, category + '/' + name, '', index + 1]),
    )
    .filter((row) => !seeded.has(row[2]))
  if (products.length) {
    await db.query(
      'INSERT INTO product_types (categoryId, name, seedName, description, displayOrder) VALUES ?',
      [products],
    )
  }
}

// Sheet1 B3:C143, matched to the original category/product keys after alias review.
const codes = new Map(Object.entries(JSON.parse(file('./hsn.json'))))

export async function importProductCodes(db) {
  const [rows] = await db.query(`
    SELECT p.id, p.seedName FROM product_types p
    JOIN product_categories c ON c.id = p.categoryId
    WHERE BINARY p.seedName = BINARY CONCAT(c.seedName, '/', p.name)
      AND p.deletedAt IS NULL AND c.deletedAt IS NULL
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
      `UPDATE product_types SET classificationCode = ?, classificationType = ?,
        classificationUpdatedAt = CURRENT_TIMESTAMP(6), updatedAt = updatedAt
       WHERE id = ? AND seedName = ? AND classificationUpdatedAt IS NULL
         AND classificationCode IS NULL AND classificationType IS NULL`,
      [code, type, id, seedName],
    )
    updated += result.affectedRows
  }
  return updated
}

export async function migrateProductDeletion(db) {
  for (const table of ['product_categories', 'product_types']) {
    await db.query('ALTER TABLE ?? ADD COLUMN IF NOT EXISTS deletedAt DATETIME(6) NULL', [table])
  }
}

export async function migrateCategoryTypes(db) {
  await db.query(`
    ALTER TABLE product_categories
    ADD COLUMN IF NOT EXISTS categoryType ENUM('Software','Hardware') NULL
  `)
  // Preserve the original catalog grouping once, including custom categories.
  await db.query(`
    UPDATE product_categories
    SET categoryType = IF(name = 'Software & Licenses', 'Software', 'Hardware'),
        updatedAt = updatedAt
    WHERE categoryType IS NULL
  `)
}

export async function migrateProducts(db) {
  for (const sql of file('./schema.sql').split(';')) {
    if (sql.trim()) await db.query(sql)
  }
  await db.query(file('./hsn.sql'))
  await migrateProductDeletion(db)
  await migrateCategoryTypes(db)
  await db.beginTransaction()
  try {
    await seed(db)
    await importProductCodes(db)
    // Only an unambiguous match may link a historical name to a master record.
    await db.query(`
      INSERT INTO ticket_products
        (ticketId, lineNo, productId, categoryId, categoryName, product, brand, model, problem)
      SELECT t.id, 1, p.id, p.categoryId, COALESCE(c.name, ''), t.product, t.brand, t.model, ''
      FROM tickets t
      LEFT JOIN (
        SELECT LOWER(name) AS label, MIN(id) AS id FROM product_types
        WHERE deletedAt IS NULL
        GROUP BY LOWER(name) HAVING COUNT(*) = 1
      ) m ON BINARY m.label = BINARY LOWER(TRIM(t.product))
      LEFT JOIN product_types p ON p.id = m.id
      LEFT JOIN product_categories c ON c.id = p.categoryId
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
  for (const table of ['product_categories', 'product_types']) {
    await db.query("GRANT SELECT, INSERT, UPDATE ON ??.?? TO ?@'127.0.0.1'", [
      database,
      table,
      account,
    ])
  }
  for (const table of ['ticket_products', 'ticket_product_serials']) {
    await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ??.?? TO ?@'127.0.0.1'", [
      database,
      table,
      account,
    ])
  }
}
