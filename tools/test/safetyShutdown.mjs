// Exercise the ownership and active-session guards only against a disposable instance.
import { database } from './stage.mjs'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

await using temp = await mkdtempDisposable(join(tmpdir(), 'itech-shutdown-'))
const instance = await database(temp.path)
const { admin } = instance
try {
  const [[{ port, pidFile }]] = await admin.query('SELECT @@port AS port, @@pid_file AS pidFile')
  assert.notEqual(port, 3306)
  const pid = Number((await readFile(pidFile, 'utf8')).trim())
  assert.ok(pid > 0)
  const script = join(temp.path, 'stop.mjs')
  const source = (await readFile('local-database.mjs', 'utf8'))
    .replaceAll('3306', String(port))
    .replace("'itech_service'", "'synthetic'")
    .replace("'D:/iTech-Local-Safety'", JSON.stringify(temp.path))
    .replace("'C:/xampp/mysql/data'", JSON.stringify(join(temp.path, 'data')))
    .replace("password: ''", 'password: process.env.TEST_DB_PASS')
    .replace(/from '([.][^']+)'/g, (_, file) => "from '" + pathToFileURL(resolve(file)).href + "'")
  assert.ok(!source.includes('3306'))
  await writeFile(script, source)
  await writeFile(join(temp.path, 'database-owner.json'), JSON.stringify({ Id: pid }))
  const shutdown = (id) =>
    spawnSync(process.execPath, [script, 'shutdown', String(id)], {
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, TEST_DB_PASS: admin.config.password },
    })
  assert.match(shutdown(pid + 1).stderr, /ownership mismatch/)
  assert.match(shutdown(pid).stderr, /Other database sessions/)
  await admin.end()
  const clean = shutdown(pid)
  assert.equal(clean.status, 0, clean.stderr)
  console.log('PASS wrong owner refused, active clients protected and clean shutdown requested')
} finally {
  await instance.close()
}
