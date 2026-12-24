import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync,
  unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const locked = process.argv.includes('--locked')
if (locked && process.version !== 'v26.15.0') throw Error('Release runner requires Node 26.15.0')
const parent = realpathSync(tmpdir())
const dir = mkdtempSync(join(parent, 'tc-isolated-release-'))
const links = []
const packages = ['backend', 'frontend', 'tc-review']
const env = { ...process.env, TEMP: dir, TMP: dir, ITECH_ISOLATED_TEST: '1' }
for (const key of Object.keys(env)) {
  if (/^(DB_|TC_|SMTP|SIGNING|AGREEMENT|PUBLIC_APP_URL|VITE_|CLOUDFLARE|ITECH_TEST_|MYSQL_|NODE_OPTIONS)/i.test(key)) {
    delete env[key]
  }
}

function run(folder, ...args) {
  const cwd = join(dir, folder)
  console.log('Checking', folder, args.slice(1).join(' ') || args[0])
  execFileSync(process.execPath, args, { cwd, env, windowsHide: true, stdio: 'inherit', timeout: 240000 })
}

function digest(folder, hash) {
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) digest(path, hash)
    else hash.update(path.slice(dir.length)).update(readFileSync(path))
  }
}

try {
  for (const name of ['shared', ...packages]) {
    cpSync(resolve('..', name), join(dir, name), {
      recursive: true,
      filter: path => !/^(node_modules|dist|tmp|coverage|uploads|backups|aira.*|\..*|access\.json|.*\.(pfx|key|pem|log|bak))$/i.test(basename(path)),
    })
  }
  writeFileSync(join(dir, 'frontend/access.json'), JSON.stringify({ sha256: '0'.repeat(64) }))
  const hash = createHash('sha256')
  digest(dir, hash)
  console.log('Isolated source and locks SHA-256', hash.digest('hex'))
  for (const name of packages) {
    if (locked) {
      run(name, process.env.npm_execpath, 'ci', '--no-fund', '--no-audit')
    } else {
      const path = join(dir, name, 'node_modules')
      symlinkSync(resolve('..', name, 'node_modules'), path, 'junction')
      links.push(path)
    }
  }
  for (const script of ['lint', 'build', 'build:signing']) {
    run('frontend', process.env.npm_execpath, 'run', script)
  }
  run('tc-review', '--test', '../frontend/test/*.test.js', '../backend/test/*.test.js',
    '../shared/tc/model.test.mjs', 'test/*.test.mjs')
  for (const test of ['firstUse', 'entry', 'p0', 'p1', 'recovery', 'customerDeletion', 'customerEdits', 'signing',
    'approvalRestart', 'generalProduct', 'products', 'quotations', 'registerCustomer', 'ticketFilters',
    'run', 'p3', 'p2']) {
    run('tc-review', 'test/' + test + '.mjs')
  }
  run('tc-review', 'test/p2.mjs', '--p4')
  console.log('PASS all release checks')
} finally {
  if (dirname(realpathSync(dir)) !== parent || !basename(dir).startsWith('tc-isolated-release-')) {
    throw Error('Unexpected staging path')
  }
  for (const link of links) unlinkSync(link)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
