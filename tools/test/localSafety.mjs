import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempDisposable, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database, freePort } from './stage.mjs'
import { verifyBackup } from '../verify-backup.mjs'

await using temp = await mkdtempDisposable(join(tmpdir(), 'itech-safety-'))
const file = join(temp.path, 'fixture.sql')
const sql =
  'CREATE TABLE fixture (id int PRIMARY KEY) ENGINE=InnoDB;\nINSERT INTO `fixture` VALUES (1);\n'
await writeFile(file, sql)
const verify = inspect => verifyBackup(file, temp.path, ['fixture'], 'utf8mb4_unicode_ci', inspect)
let inspected = false
const counts = await verify(async db => {
  const [[row]] = await db.query('SELECT id FROM fixture')
  assert.equal(row.id, 1)
  await assert.rejects(db.query('DELETE FROM fixture'), { code: 'ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION' })
  inspected = true
})
assert.equal(inspected, true)
assert.deepEqual(counts, { fixture: 1 })
console.log('PASS isolated restore inspection rejects writes')
await writeFile(file, sql + 'DELETE FROM fixture;\n')
await assert.rejects(verify, /verification failed/)
console.log('PASS isolated restore and detection of missing records')

const instance = await database(temp.path)
const config = instance.users.test_host
const port = await freePort()
const child = fork('../backend/server.js', [], {
  windowsHide: true,
  env: {
    SystemRoot: process.env.SystemRoot,
    DB_HOST: config.host,
    DB_PORT: String(config.port),
    DB_NAME: config.database,
    DB_USER: config.user,
    DB_PASSWORD: config.password,
    PORT: String(port),
    TC_ENABLED: 'false',
    SIGNING_ENABLED: 'false',
  },
})
try {
  const exit = once(child, 'exit')
  const [ready] = await Promise.race([once(child, 'message'), exit])
  assert.equal(ready.port, port)
  const url = 'http://127.0.0.1:' + port + '/api/health'
  assert.equal((await fetch(url)).status, 200)
  child.send('shutdown')
  assert.equal((await exit)[0], 0)
  assert.equal((await instance.admin.query('SELECT 1 AS ok'))[0][0].ok, 1)
  console.log('PASS clean API exit leaves separately started database online')
} finally {
  if (child.connected) child.disconnect()
  await instance.close()
}
