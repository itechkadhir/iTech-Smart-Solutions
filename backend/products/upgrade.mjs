// Setup must never seed an empty catalog beside an existing linked one.
export async function checkCatalog(db) {
  const [links] = await db.query(`
    SELECT REFERENCED_TABLE_NAME AS catalog, REFERENCED_TABLE_SCHEMA AS dbName,
           DATABASE() AS currentDb
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ticket_products'
      AND COLUMN_NAME = 'productId' AND REFERENCED_TABLE_NAME IS NOT NULL
  `)
  if (links.some(link => link.catalog !== 'products' || link.dbName !== link.currentDb)) {
    throw Error('Finish the offline catalog upgrade and transfer table permissions before setup.')
  }
}
