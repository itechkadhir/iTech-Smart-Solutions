import { realpathSync } from 'node:fs'
import mysql from 'mysql2/promise'
import { grantSigning, migrateSignatures } from './migration.js'

const env = process.env
const target = { host: '127.0.0.1', port: 3306, database: 'itech_service' }
const account = 'itech_signing'
if (
  env.DB_HOST !== target.host ||
  Number(env.DB_PORT) !== target.port ||
  env.DB_NAME !== target.database ||
  env.DB_USER !== 'itech_app' ||
  env.SIGNING_DB_USER !== account ||
  !(env.SIGNING_DB_PASSWORD?.length >= 32)
) {
  throw Error(
    'Expected local XAMPP settings and a dedicated signing account with a strong password.',
  )
}

const admin = await mysql.createConnection({
  ...target,
  user: 'root',
  password: env.MYSQL_ADMIN_PASSWORD ?? '',
})

try {
  const [[info]] = await admin.query('SELECT @@datadir AS folder')
  if (realpathSync(info.folder) !== realpathSync('C:/xampp/mysql/data')) {
    throw Error('Unexpected database instance')
  }
  const [existing] = await admin.execute('SELECT Host FROM mysql.user WHERE User=?', [
    account,
  ])
  if (existing.length) {
    if (existing.length !== 1 || existing[0].Host !== target.host)
      throw Error('Unexpected account')
    const signer = await mysql.createConnection({
      host: target.host,
      port: target.port,
      user: account,
      password: env.SIGNING_DB_PASSWORD,
    })
    await signer.end()
  }
  await migrateSignatures(admin)
  if (!existing.length) {
    await admin.query("CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?", [
      account,
      env.SIGNING_DB_PASSWORD,
    ])
  }
  await grantSigning(admin, target.database, env.DB_USER, account)
  console.log('Local signature tables and restricted grants are ready.')
} catch {
  console.error(
    'Signing setup failed. Check the local instance, grants, account and table ownership.',
  )
  process.exitCode = 1
} finally {
  await admin.end()
}
