// Manual XAMPP backup and isolated restore. Never imported by the application.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Writable } from 'node:stream'
import { createGzip, createGunzip } from 'node:zlib'

const [mode, archive, keyFile, defaults, port, database] = process.argv.slice(2)
const bin = process.env.ITECH_MYSQL_BIN || 'C:/xampp/mysql/bin'
const prefix = Buffer.from('ITECH01')
const headerSize = prefix.length + 12
const tagSize = 16

function client(name, args, output) {
  const child = spawn(join(bin, name + '.exe'), [
    '--defaults-file=' + resolve(defaults),
    '--host=127.0.0.1', '--protocol=tcp', '--port=' + port, ...args,
  ], { windowsHide: true, stdio: [output ? 'ignore' : 'pipe', output ? 'pipe' : 'ignore', 'ignore'] })
  const done = once(child, 'close').then(([status]) => {
    if (status !== 0) throw Error('Database client failed')
  })
  return { child, done }
}

async function backup(key) {
  const file = await open(archive, 'wx', 0o600)
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(prefix)
    await file.writeFile(Buffer.concat([prefix, iv]))
    const { child, done } = client('mysqldump', [
      '--single-transaction', '--quick', '--hex-blob', '--skip-add-drop-table',
      '--skip-add-locks', '--default-character-set=utf8mb4', database,
    ], true)
    // A failed or incomplete dump must never receive a valid authentication tag.
    const sink = new Writable({
      write(chunk, encoding, callback) {
        file.writeFile(chunk).then(() => callback(), callback)
      },
    })
    try {
      await Promise.all([done, pipeline(child.stdout, createGzip(), cipher, sink)])
    } catch (error) {
      child.kill()
      throw error
    }
    await file.writeFile(cipher.getAuthTag())
    await file.sync()
  } finally {
    await file.close()
  }
}

async function verify(key, restore) {
  const file = await open(archive, 'r')
  try {
    const { size } = await file.stat()
    const header = Buffer.alloc(headerSize)
    const tag = Buffer.alloc(tagSize)
    if (size <= headerSize + tagSize) throw Error('Incomplete archive')
    await file.read(header, 0, headerSize, 0)
    await file.read(tag, 0, tagSize, size - tagSize)
    if (!header.subarray(0, prefix.length).equals(prefix)) throw Error('Unknown archive')
    const decrypt = () => {
      const input = file.createReadStream({
        start: headerSize, end: size - tagSize - 1, autoClose: false,
      })
      const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(prefix.length))
      decipher.setAAD(prefix)
      decipher.setAuthTag(tag)
      return [input, decipher]
    }
    // Authenticate the entire archive before starting any database client.
    await pipeline(...decrypt(), new Writable({ write(chunk, encoding, callback) { callback() } }))
    if (!restore) return
    const probe = client('mysql', ['--batch', '--skip-column-names', '-e', 'SHOW TABLES', database], true)
    let empty = true
    probe.child.stdout.on('data', () => { empty = false })
    await probe.done
    if (!empty) throw Error('Restore target is not empty')
    const { child, done } = client('mysql', [
      '--binary-mode', '--local-infile=0', '--default-character-set=utf8mb4', database,
    ], false)
    await Promise.all([done, pipeline(...decrypt(), createGunzip(), child.stdin)])
  } finally {
    await file.close()
  }
}

async function run() {
  if (!archive || !keyFile || !['backup', 'verify', 'restore-test'].includes(mode)) {
    throw Error('Usage error')
  }
  const key = await readFile(keyFile)
  if (key.length !== 32) throw Error('Expected 32-byte key')
  if (mode !== 'verify') {
    if (!defaults || !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535 ||
        !/^[a-zA-Z0-9_]+$/.test(database ?? '')) throw Error('Invalid database settings')
    if (mode === 'restore-test' && (+port === 3306 || !/^itech_restore_\w+$/.test(database))) {
      throw Error('Use a separate test instance and empty restore schema')
    }
  }
  if (mode === 'backup') await backup(key)
  await verify(key, mode === 'restore-test')
  console.log(mode + ' completed and archive authenticated')
}

run().catch(() => {
  console.error('Recovery operation failed. Check arguments, credentials, key, file and storage.')
  process.exitCode = 1
})
