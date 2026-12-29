// Exercise the ownership and active-session guards only against a disposable instance.
import { database } from './stage.mjs'
import { mkdtempDisposable, readFile, writeFile, readdir } from 'node:fs/promises'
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
    .replace(/database,\s+\]\)/, 'database, ], { password: process.env.TEST_DB_PASS })')
    .replace(/from '([.][^']+)'/g, (_, file) => "from '" + pathToFileURL(resolve(file)).href + "'")
  assert.ok(!source.includes('3306'))
  await writeFile(script, source)
  await writeFile(join(temp.path, 'database-owner.json'), JSON.stringify({ Id: pid }))
  const check = (action, id) =>
    spawnSync(process.execPath, [script, action, String(id)], {
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, TEST_DB_PASS: admin.config.password },
    })
  assert.match(check('watch', pid + 1).stderr, /listener changed/)
  const onlineCheck = async (action) => {
    const result = check(action, pid)
    assert.equal(result.status, 0, result.stderr)
    const report = JSON.parse(await readFile(join(temp.path, 'status.json')))
    assert.equal(report.state, 'Online')
    return report.verifiedBackup
  }
  const daily = await onlineCheck('watch')
  assert.equal(await onlineCheck('watch'), daily)
  const extra = await onlineCheck('backup-now')
  assert.notEqual(extra, daily)
  assert.equal(JSON.parse(await readFile(join(temp.path, extra + '.verified.json'))).file, extra)
  assert.equal(await onlineCheck('backup'), daily)
  const manifest = (await readdir(temp.path)).find((name) => /^\d{4}-\d\d-\d\d\.verified\.json$/.test(name))
  await admin.query('CREATE TABLE added_after_backup (id INT PRIMARY KEY) ENGINE=InnoDB')
  const updated = await onlineCheck('watch')
  assert.notEqual(updated, daily)
  assert.equal(await onlineCheck('watch'), updated)
  await writeFile(join(temp.path, manifest), '{')
  assert.notEqual(await onlineCheck('watch'), updated)
  assert.equal((await readdir(temp.path)).filter(name => name.endsWith('.sql')).length, 4)
  console.log('PASS wrong PID refused, verified daily backup reuse, extra backup and manifest recovery')
  assert.match(check('shutdown', pid + 1).stderr, /ownership mismatch/)
  assert.match(check('shutdown', pid).stderr, /Other database sessions/)
  await admin.end()
  const clean = check('shutdown', pid)
  assert.equal(clean.status, 0, clean.stderr)
  console.log('PASS wrong owner refused, active clients protected and clean shutdown requested')
} finally {
  await instance.close()
}
