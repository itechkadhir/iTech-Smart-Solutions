import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { parseEnv } from 'node:util'
import mysql from 'mysql2/promise'
import { migrate, migrateDevelopmentR2 } from './migration.mjs'

const file = new URL('../.env', import.meta.url)
const config = parseEnv(readFileSync(file, 'utf8'))
const account = 'itech_tc'
const target = {
  host: '127.0.0.1',
  port: 3306,
  database: 'itech_service',
}
const grants = {
  tc_lists: 'SELECT,INSERT,UPDATE,DELETE',
  tc_revisions: 'SELECT,INSERT,UPDATE',
  tc_tasks: 'SELECT,INSERT,UPDATE',
  tc_stars: 'SELECT,INSERT,DELETE',
}

function check(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { reason: message })
}

async function verifyLogin(password) {
  const connection = await mysql.createConnection({ ...target, user: account, password })
  try {
    const [[row]] = await connection.query('SELECT CURRENT_USER() AS principal')
    check(row.principal === account + '@127.0.0.1', 'Unexpected team account')
  } finally {
    await connection.end()
  }
}

async function setup(db) {
  const [[info]] = await db.query('SELECT @@datadir AS directory, DATABASE() AS name')
  check(
    info.name === target.database &&
      realpathSync(info.directory) === realpathSync('C:/xampp/mysql/data'),
    'Unexpected XAMPP instance',
  )
  const [host] = await db.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
       AND TABLE_NAME IN ('customers','tickets','service_reports')`,
  )
  check(host.length === 3, 'Missing expected iTech tables')

  const [accounts] = await db.query('SELECT Host FROM mysql.user WHERE User = ?', [account])
  const configured = config.TC_DB_USER !== undefined || config.TC_DB_PASSWORD !== undefined
  if (configured) {
    check(config.TC_DB_USER === account && config.TC_DB_PASSWORD, 'Check existing team configuration')
  }
  if (accounts.length) {
    check(configured && accounts.length === 1 && accounts[0].Host === target.host, 'Account collision')
    await verifyLogin(config.TC_DB_PASSWORD)
  }

  if (process.argv.includes('--shared-r2')) {
    check(configured && accounts.length === 1, 'Expected an installed team board')
    const result = await migrateDevelopmentR2(db, { enabled: true })
    for (const name of ['tc_reminder', 'tc_hold']) {
      await db.query(
        "GRANT SELECT,INSERT,UPDATE,DELETE ON itech_service.?? TO 'itech_tc'@'127.0.0.1'",
        [name],
      )
    }
    check(await migrateDevelopmentR2(db, { enabled: true }) === 'unchanged', 'Verify R2 schema')
    console.log('Local R2 schema ' + result + '. Both additional tables verified.')
    return
  }

  const result = await migrate(db, { enabled: true })
  const password = config.TC_DB_PASSWORD ?? randomBytes(32).toString('hex')
  if (!configured) {
    appendFileSync(file, '\nTC_DB_USER=' + account + '\nTC_DB_PASSWORD=' + password + '\n')
  }
  if (!accounts.length) {
    await db.query("CREATE USER 'itech_tc'@'127.0.0.1' IDENTIFIED BY ?", [password])
  }
  for (const [name, permissions] of Object.entries(grants)) {
    await db.query(
      "GRANT " + permissions + " ON itech_service.?? TO 'itech_tc'@'127.0.0.1'",
      [name],
    )
  }
  await verifyLogin(password)
  console.log('Tasks and Calendar schema ' + result + ' in itech_service. Team login verified.')
}

let admin
try {
  check(
    config.DB_HOST === target.host &&
      Number(config.DB_PORT) === target.port &&
      config.DB_NAME === target.database &&
      config.DB_USER === 'itech_app',
    'Expected local iTech development settings',
  )
  admin = await mysql.createConnection({
    ...target,
    user: 'root',
    password: process.env.MYSQL_ADMIN_PASSWORD ?? '',
  })
  await setup(admin)
} catch (error) {
  console.error('Tasks setup stopped:', error.reason ?? error.code ?? error.name)
  process.exitCode = 1
} finally {
  await admin?.end()
}
