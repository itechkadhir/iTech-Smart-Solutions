import { readFileSync } from 'node:fs'

const ddl = readFileSync(new URL('./001.sql', import.meta.url), 'utf8')
const tables = [...ddl.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((item) => item[1])

export async function migrateSignatures(db) {
  const [[lock]] = await db.query("SELECT GET_LOCK('itech.signing.v1', 10) AS acquired")
  if (!lock.acquired) throw Error('Another signature setup is running')
  try {
    const [found] = await db.query(
      `SELECT TABLE_NAME, TABLE_COMMENT FROM information_schema.TABLES
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)`,
      [tables],
    )
    if (found.some((row) => row.TABLE_COMMENT !== 'itech.signing.v1')) {
      throw Error('Existing object conflicts with signing tables')
    }
    for (const sql of ddl.split(';')) if (sql.trim()) await db.query(sql)
  } finally {
    await db.query("SELECT RELEASE_LOCK('itech.signing.v1')")
  }
}

// Only the public service inserts signatures. Neither account can edit signed rows.
export async function grantSigning(db, database, staff, signer) {
  for (const [account, requests, signed] of [
    [staff, 'SELECT,INSERT,UPDATE (revokedAt)', 'SELECT,INSERT'],
    [signer, 'SELECT,UPDATE (viewedAt,correctionAt,reason,signedAt)', 'INSERT'],
  ]) {
    for (const [table, grants] of [
      ['service_signature_requests', requests],
      ['service_signatures', account === staff ? 'SELECT' : signed],
      ['service_signature_events', signed],
    ]) {
      await db.query('GRANT ' + grants + " ON ??.?? TO ?@'127.0.0.1'", [
        database,
        table,
        account,
      ])
    }
  }
}
