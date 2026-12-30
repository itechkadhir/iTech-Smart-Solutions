import { spawn } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, closeSync, openSync, realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import mysql from '../backend/node_modules/mysql2/promise.js'

export const bin = 'C:/xampp/mysql/bin'
export async function run(name, args, { input, password = '', cwd } = {}) {
  const fd = input ? openSync(input, 'r') : null
  try {
    const child = spawn(join(bin, name + '.exe'), args, {
      cwd,
      windowsHide: true,
      stdio: [fd ?? 'ignore', 'ignore', 'ignore'],
      env: { ...process.env, MYSQL_PWD: password },
    })
    const [code] = await once(child, 'exit')
    if (code !== 0) throw Error(name + ' failed with exit code ' + code)
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

export async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// One INSERT per record lets verification use the dump's own consistent snapshot.
export async function verifyBackup(file, folder, tables, collation, inspectRestore) {
  if (!/^utf8mb4_[a-z0-9_]+$/.test(collation)) throw Error('Unexpected database collation')
  const counts = new Map(tables.map((name) => [name, 0]))
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!line.startsWith('INSERT INTO ')) continue
    const name = /^INSERT INTO `(\w+)` VALUES /.exec(line)?.[1]
    if (!counts.has(name)) throw Error('Unexpected backup format')
    counts.set(name, counts.get(name) + 1)
  }
  const data = await mkdtemp(join(folder, 'restore-'))
  const password = randomBytes(24).toString('hex')
  const pipe = 'itech-verify-' + randomBytes(16).toString('hex')
  let server, connection
  try {
    await run('mariadb-install-db', ['--datadir=' + data, '--password=' + password, '--silent'], {
      cwd: data,
    })
    // No TCP listener, production config, live data files or event execution.
    server = spawn(
      join(bin, 'mysqld.exe'),
      [
        '--no-defaults',
        '--basedir=C:/xampp/mysql',
        '--datadir=' + data,
        '--tmpdir=' + data,
        '--skip-networking',
        '--enable-named-pipe',
        '--socket=' + pipe,
        '--skip-log-bin',
        '--event-scheduler=OFF',
        '--console',
      ],
      { cwd: data, windowsHide: true, stdio: 'ignore' },
    )
    await once(server, 'spawn')
    for (let i = 0; i < 150 && server.exitCode === null; i++) {
      try {
        connection = await mysql.createConnection({
          socketPath: '\\\\.\\pipe\\' + pipe,
          user: 'root',
          password,
          connectTimeout: 1000,
        })
        break
      } catch {
        await wait(200)
      }
    }
    if (!connection) throw Error('Isolated restore database did not start')
    const [[row]] = await connection.query('SELECT @@datadir AS path')
    if (realpathSync(row.path) !== realpathSync(data)) throw Error('Restore destination mismatch')
    await connection.query('CREATE DATABASE verification CHARACTER SET utf8mb4 COLLATE ' + collation)
    await connection.query('USE verification')
    await run(
      'mysql',
      [
        '--no-defaults',
        '--protocol=PIPE',
        '--socket=' + pipe,
        '--user=root',
        '--binary-mode',
        '--database=verification',
      ],
      { input: file, password, cwd: data },
    )
    const [restored] = await connection.query('SHOW TABLES')
    if (restored.length !== counts.size || !counts.size) throw Error('Table count mismatch')
    for (const [table, expected] of counts) {
      const [[result]] = await connection.query('CHECK TABLE ??', [table])
      const [[{ total }]] = await connection.query('SELECT COUNT(*) AS total FROM ??', [table])
      if (result.Msg_text !== 'OK' || total !== expected)
        throw Error('Restore verification failed for ' + table)
    }
    // Optional read-only inspection of the disposable restore before teardown.
    if (inspectRestore) {
      await connection.query('START TRANSACTION READ ONLY')
      try {
        await inspectRestore(connection)
      } finally {
        await connection.rollback()
      }
    }
    return Object.fromEntries(counts)
  } finally {
    if (connection) {
      await connection.query('SHUTDOWN').catch(() => {})
      connection.destroy()
    }
    // Only the private, disposable child can be terminated on failed initialization.
    if (server?.pid && server.exitCode === null) {
      const timeout = setTimeout(() => server.kill(), 15000)
      await once(server, 'exit')
      clearTimeout(timeout)
    }
    await rm(data, { recursive: true, force: true, maxRetries: 4 })
  }
}
