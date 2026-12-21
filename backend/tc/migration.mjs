import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const sql = readFileSync(new URL('./001.sql', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const tables = [...sql.matchAll(/CREATE TABLE (tc_\w+)/g)].map((m) => m[1]).sort()
const owner = 'itech.tasks-calendar.v1'

async function signature(db) {
  const digest = createHash('sha256').update(sql)
  for (const name of tables) {
    const [[row]] = await db.query('SHOW CREATE TABLE ??', [name])
    digest.update(row['Create Table'])
  }
  return digest.digest('hex')
}

// Explicit setup only. Never run on app start or first request.
export async function migrate(db, { enabled = false } = {}) {
  if (enabled !== true) return 'disabled'
  const [[lock]] = await db.query("SELECT GET_LOCK(CONCAT('tc:',DATABASE()),5) AS acquired")
  if (lock.acquired !== 1) throw Error('Migration lock unavailable')
  try {
    const [objects] = await db.query(`
 SELECT TABLE_NAME AS name,TABLE_COMMENT AS owner FROM information_schema.TABLES
 WHERE TABLE_SCHEMA=DATABASE() AND LOWER(LEFT(TABLE_NAME,3))='tc_'
 UNION ALL SELECT TRIGGER_NAME,NULL FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND
 (LOWER(LEFT(TRIGGER_NAME,3))='tc_' OR LOWER(LEFT(EVENT_OBJECT_TABLE,3))='tc_')
 UNION ALL SELECT ROUTINE_NAME,NULL FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() AND LOWER(LEFT(ROUTINE_NAME,3))='tc_'
 UNION ALL SELECT EVENT_NAME,NULL FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE() AND LOWER(LEFT(EVENT_NAME,3))='tc_'
 UNION ALL SELECT CONSTRAINT_NAME,NULL FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND LOWER(LEFT(CONSTRAINT_NAME,3))='tc_' AND LEFT(TABLE_NAME,3)<>'tc_'
 UNION ALL SELECT INDEX_NAME,NULL FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(LEFT(INDEX_NAME,3))='tc_' AND LEFT(TABLE_NAME,3)<>'tc_'
 `)
    if (objects.length) {
      if (
        objects.some((o) => o.owner !== owner) ||
        objects
          .map((o) => o.name)
          .sort()
          .join() !== tables.join()
      )
        throw Error('Namespace collision or incomplete migration')
      const [markers] = await db.query('SELECT version,signature FROM tc_schema')
      if (
        markers.length !== 1 ||
        markers[0].version !== 1 ||
        markers[0].signature !== (await signature(db))
      )
        throw Error('Schema ownership or shape mismatch')
      return 'unchanged'
    }
    for (const statement of sql.split(';')) if (statement.trim()) await db.query(statement)
    await db.execute('INSERT INTO tc_schema VALUES(1,?)', [await signature(db)])
    return 'created'
  } finally {
    await db.query("SELECT RELEASE_LOCK(CONCAT('tc:',DATABASE()))")
  }
}
