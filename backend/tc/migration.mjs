import { readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname } from 'node:path'

function definition(version) {
  const file = new URL('./00' + version + '.sql', import.meta.url)
  const sql = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const tables = [...sql.matchAll(/CREATE TABLE (tc_\w+)/g)].map((m) => m[1]).sort()
  return { version, sql, tables, owner: 'itech.tasks-calendar.v' + version }
}

const r1 = definition(1)

async function signature(db, { sql, tables }) {
  const digest = createHash('sha256').update(sql)
  for (const name of tables) {
    const [[row]] = await db.query('SHOW CREATE TABLE ??', [name])
    digest.update(row['Create Table'])
  }
  return digest.digest('hex')
}

async function installedVersion(db) {
  const [objects] = await db.query(`
 SELECT TABLE_NAME AS name,TABLE_COMMENT AS owner FROM information_schema.TABLES
 WHERE TABLE_SCHEMA=DATABASE() AND LOWER(LEFT(TABLE_NAME,3))='tc_'
 UNION ALL SELECT TRIGGER_NAME,NULL FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND
 (LOWER(LEFT(TRIGGER_NAME,3))='tc_' OR LOWER(LEFT(EVENT_OBJECT_TABLE,3))='tc_')
 UNION ALL SELECT ROUTINE_NAME,NULL FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() AND LOWER(LEFT(ROUTINE_NAME,3))='tc_'
 UNION ALL SELECT EVENT_NAME,NULL FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE() AND LOWER(LEFT(EVENT_NAME,3))='tc_'
 UNION ALL SELECT CONSTRAINT_NAME,NULL FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND LOWER(LEFT(CONSTRAINT_NAME,3))='tc_' AND LOWER(LEFT(TABLE_NAME,3))<>'tc_'
 UNION ALL SELECT INDEX_NAME,NULL FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(LEFT(INDEX_NAME,3))='tc_' AND LOWER(LEFT(TABLE_NAME,3))<>'tc_'
 `)
  if (!objects.length) return 0
  const versions = [r1]
  if (objects.some(o => o.owner === 'itech.tasks-calendar.v2')) versions.push(definition(2))
  const expected = new Map(versions.flatMap(v => v.tables.map(name => [name, v.owner])))
  if (objects.length !== expected.size ||
      objects.some(o => !expected.has(o.name) || expected.get(o.name) !== o.owner))
    throw Error('Namespace collision or incomplete migration')

  const [markers] = await db.query('SELECT version,signature FROM tc_schema ORDER BY version')
  if (markers.length !== versions.length) throw Error('Incomplete schema history')
  for (const [i, version] of versions.entries()) {
    if (markers[i].version !== version.version || markers[i].signature !== await signature(db, version))
      throw Error('Schema ownership or shape mismatch')
  }
  return versions.length
}

async function install(db, version) {
  // MariaDB DDL commits implicitly. Never adopt or drop unmarked objects on retry.
  for (const statement of version.sql.split(';')) if (statement.trim()) await db.query(statement)
  await db.execute('INSERT INTO tc_schema (version,signature) VALUES(?,?)',
    [version.version, await signature(db, version)])
  return 'created'
}

async function underLock(db, run) {
  const [[lock]] = await db.query("SELECT GET_LOCK(CONCAT('tc:',DATABASE()),5) AS acquired")
  if (lock.acquired !== 1) throw Error('Migration lock unavailable')
  try {
    return await run(await installedVersion(db))
  } finally {
    await db.query("SELECT RELEASE_LOCK(CONCAT('tc:',DATABASE()))")
  }
}

// The original setup command can verify either version, but only creates R1.
export async function migrate(db, { enabled = false } = {}) {
  if (enabled !== true) return 'disabled'
  return underLock(db, current => current === 0 ? install(db, r1) : 'unchanged')
}

// The synthetic test entry point never accepts a local installation.
export async function migrateR2(db, { enabled = false } = {}) {
  if (enabled !== true) return 'disabled'
  const [[target]] = await db.query(`
    SELECT DATABASE() AS dbName, @@datadir AS dataDir, @@port AS port,
      @@in_transaction AS inTxn, @@autocommit AS autoCommit,
      @@foreign_key_checks AS checkKeys, @@check_constraint_checks AS checkValues`)
  if (target.dbName !== 'synthetic' || [3306, 3307].includes(Number(target.port)) ||
      target.inTxn || !target.autoCommit || !target.checkKeys || !target.checkValues)
    throw Error('R2 requires a clean disposable staging connection')
  const data = realpathSync(target.dataDir)
  const dir = dirname(data)
  if (basename(data) !== 'data' || !/^tc-isolated-[a-zA-Z0-9]{6}$/.test(basename(dir)) ||
      dirname(dir) !== realpathSync(tmpdir()))
    throw Error('R2 requires a disposable staging directory')

  return upgradeR1(db)
}

// Separate from the disposable entry point. No automatic migration at startup.
export async function migrateDevelopmentR2(db, { enabled = false } = {}) {
  if (enabled !== true) return 'disabled'
  const [[target]] = await db.query(`
    SELECT DATABASE() AS dbName, @@datadir AS dataDir, @@port AS port,
      @@in_transaction AS inTxn, @@autocommit AS autoCommit,
      @@foreign_key_checks AS checkKeys, @@check_constraint_checks AS checkValues`)
  if (target.dbName !== 'itech_service' || Number(target.port) !== 3306 ||
      target.inTxn || !target.autoCommit || !target.checkKeys || !target.checkValues ||
      realpathSync(target.dataDir) !== realpathSync('C:/xampp/mysql/data'))
    throw Error('Expected local iTech development database')
  return upgradeR1(db)
}

function upgradeR1(db) {
  return underLock(db, current => {
    if (!current) throw Error('Verified R1 schema required')
    return current === 1 ? install(db, definition(2)) : 'unchanged'
  })
}
