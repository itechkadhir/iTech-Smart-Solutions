import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join, resolve, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { build } from '../../frontend/node_modules/vite/dist/node/index.js'
import react from '../../frontend/node_modules/@vitejs/plugin-react/dist/index.js'
import mysql from '../../backend/node_modules/mysql2/promise.js'
import { grantService, migrateService } from '../../backend/migrate.js'
import { createRequire } from 'node:module'

const token = () => randomBytes(20).toString('hex')
const bin = 'C:/xampp/mysql/bin'
// Windows can assign low ephemeral ports, including browser-blocked 10080.
// Exclude the app's listeners as well as restricted HTTP ports above 1023.
const excludedPorts = new Set([
  1080, 1719, 1720, 1723, 2049, 3001, 3012, 3013, 3306, 3659, 4045, 4190,
  5060, 5061, 5173, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
])

async function allocatePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

export async function freePort(allocate = allocatePort) {
  for (let attempt = 0; attempt < 32; attempt++) {
    const port = await allocate()
    if (port > 1023 && !excludedPorts.has(port)) return port
  }
  throw Error('No browser-compatible test port available on 127.0.0.1')
}

export async function database(dir) {
  const data = join(dir, 'data')
  const password = token(),
    port = await freePort()
  assert.ok(![3001, 3012, 3013, 3306, 5173].includes(port))
  try {
    execFileSync(
      join(bin, 'mariadb-install-db.exe'),
      ['--datadir=' + data, '--password=' + password, '--port=' + port, '--silent'],
      { cwd: dir, windowsHide: true, stdio: 'pipe' },
    )
  } catch (err) {
    throw Error(
      'Temporary installer failed ' +
        err.code +
        ' ' +
        String(err.stderr).replaceAll(password, '[removed]'),
    )
  }
  const processDb = spawn(
    join(bin, 'mysqld.exe'),
    [
      '--no-defaults',
      '--datadir=' + data,
      '--basedir=C:/xampp/mysql',
      '--bind-address=127.0.0.1',
      '--port=' + port,
      '--skip-name-resolve',
      '--skip-log-bin',
      '--console',
    ],
    { cwd: dir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let diagnostics = ''
  processDb.stderr.on('data', (chunk) => {
    diagnostics += chunk
  })
  const config = {
    host: '127.0.0.1',
    port,
    user: 'root',
    password,
    dateStrings: true,
    connectTimeout: 500,
  }
  try {
    let admin
    for (let i = 0; i < 100; i++) {
      if (processDb.exitCode !== null) throw Error(diagnostics.slice(-900))
      try {
        admin = await mysql.createConnection(config)
        break
      } catch {
        await pause(120)
      }
    }
    if (!admin) throw Error('Private MariaDB not ready: ' + diagnostics.slice(-600))
    const [[row]] = await admin.query('SELECT @@datadir AS path,VERSION() AS version')
    assert.equal(realpathSync(row.path), realpathSync(data))
    assert.match(row.version, /^10\.11\.19-MariaDB/)
    console.log('Disposable MariaDB', row.version)
    await admin.query(
      'CREATE DATABASE synthetic CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    )
    await admin.query('USE synthetic')
    await migrateService(admin)
    const users = {}
    for (const user of ['test_host', 'test_tc']) {
      users[user] = { ...config, user, password: token(), database: 'synthetic' }
      await admin.query("CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?", [
        user,
        users[user].password,
      ])
    }
    await grantService(admin, 'synthetic', 'test_host')
    return {
      admin,
      users,
      async close() {
        await admin.query('SHUTDOWN').catch(() => {})
        await admin.end()
        if (processDb.exitCode === null)
          await Promise.race([once(processDb, 'exit'), pause(2200)])
        if (processDb.exitCode === null) processDb.kill()
      },
    }
  } catch (error) {
    processDb.kill()
    throw error
  }
}

export async function grantTeamTables(db) {
  for (const [name, grants] of Object.entries({
    tc_lists: 'SELECT,INSERT,UPDATE,DELETE',
    tc_revisions: 'SELECT,INSERT,UPDATE',
    tc_tasks: 'SELECT,INSERT,UPDATE',
    tc_stars: 'SELECT,INSERT,DELETE',
  }))
    await db.query('GRANT ' + grants + " ON synthetic.?? TO 'test_tc'@'127.0.0.1'", [name])
}

function source(path) {
  return readFileSync('../' + path, 'utf8').replaceAll('\r\n', '\n')
}
export async function prepare(dir) {
  const front = join(dir, 'frontend'),
    back = join(dir, 'backend')
  const put = (file, text) => writeFileSync(join(dir, file), text)
  const allowlist = (_, to) =>
    !/(^|[\\/])(aira[^\\/]*|sampleTickets\.js|\.env[^\\/]*)$/i.test(to)
  cpSync('../frontend/src', join(front, 'src'), { recursive: true, filter: allowlist })
  mkdirSync(join(front, 'public'))
  cpSync('../frontend/public/mark.svg', join(front, 'public/mark.svg'))
  cpSync('../frontend/index.html', join(front, 'index.html'))
  cpSync('../backend/products', join(back, 'products'), { recursive: true })
  cpSync('../backend/tc', join(back, 'tc'), { recursive: true, filter: allowlist })
  cpSync('../shared/tc', join(dir, 'shared', 'tc'), { recursive: true, filter: allowlist })
  cpSync('../shared/reports', join(dir, 'shared', 'reports'), { recursive: true, filter: allowlist })
  put('backend/reportRoutes.js', source('backend/reportRoutes.js'))
  put('backend/quotations.js', source('backend/quotations.js'))
  mkdirSync(join(back, 'signing'))
  put('backend/signing/snapshot.js', source('backend/signing/snapshot.js'))
  put('backend/signing/validation.js', source('backend/signing/validation.js'))
  put('shared/customerKey.mjs', source('shared/customerKey.mjs'))
  put('shared/recordOptions.mjs', source('shared/recordOptions.mjs'))
  put('backend/recordOrder.js', source('backend/recordOrder.js'))
  put('backend/search.js', source('backend/search.js'))
  put('package.json', '{"type":"module"}')
  put('backend/runtime.js', source('backend/runtime.js'))
  put('backend/recordVersions.js', source('backend/recordVersions.js'))
  put('backend/serviceReports.js', source('backend/serviceReports.js'))
  put('backend/customerLookup.js', source('backend/customerLookup.js'))
  put('backend/readModels.js', source('backend/readModels.js'))
  const require = createRequire(resolve('../backend/package.json'))
  const dependencies = (text) =>
    text.replace(
      /from ['"](mysql2\/promise|express)['"]/g,
      (_, dep) => "from '" + pathToFileURL(require.resolve(dep)).href + "'",
    )
  put(
    'backend/tc/routes.mjs',
    dependencies(readFileSync(join(back, 'tc/routes.mjs'), 'utf8')),
  )
  // Only in the temporary fixture: inject a private pool, export the listener factory, and replace the environment.
  const server = source('backend/server.js')
  const mount = /const teamPool =[\s\S]+?app\.use\('\/api\/tc', tasksCalendar\(team\)\)/
  const host = server.replace(mount, "app.use('/api/tc', tasksCalendar(staging))")
  const team = server
    .replace(
      /const teamPool =[\s\S]+?const team = teamAccess/,
      'const teamPool = staging.pool\nconst team = teamAccess',
    )
    .replace('port: PORT,', 'port: staging.port,')
    .replace('process.env.TC_ENABLED', 'undefined')
  const fixture = (src) =>
    dependencies(
      src
        .replace(
          /const \{ DB_HOST[\s\S]+?const app = express\(\)/,
          'export function createHost(db,staging){\nconst signatures = staging?.signatures\nconst app = express()',
        )
        .replace(/await db.query\('SELECT 1'\)\s*const server = app.listen[\s\S]+$/, 'return app\n}'),
    )
  const before = fixture(server.replace(mount, ''))
  for (const src of [before, fixture(team), fixture(host)]) {
    assert.ok(
      src.includes('export function createHost') &&
        !/process\.env|app\.listen|mysql\.createPool/.test(src),
    )
  }
  put('backend/team.mjs', fixture(team))
  put('backend/before.mjs', before)
  put('backend/after.mjs', fixture(host))
  const modules = resolve('../frontend/node_modules').replaceAll('\\', '/')
  const buildShell = (outDir) =>
    build({
      root: front,
      build: { outDir },
      define: { 'import.meta.env.VITE_API_BASE': JSON.stringify('/api') },
      envFile: false,
      configFile: false,
      logLevel: 'error',
      plugins: [react()],
      resolve: {
        alias: [
          'react',
          'react-dom',
          'lucide-react',
          '@fontsource-variable',
          'xlsx',
          'pdfmake',
          '@fontsource',
        ].map((find) => ({ find, replacement: modules + '/' + find })),
      },
    })
  await buildShell('dist')
  const load = async (name) =>
    (await import(pathToFileURL(join(back, name + '.mjs')))).createHost
  return {
    before: await load('before'),
    after: await load('after'),
    team: await load('team'),
  }
}

export async function serve(factory, dir) {
  const port = await freePort()
  const origin = 'http://127.0.0.1:' + port
  let server
  try {
    const app = factory(origin)
    const require = createRequire(resolve('../backend/package.json'))
    app.use(require('express').static(join(dir, 'frontend', 'dist')))
    server = app.listen(port, '127.0.0.1')
    await once(server, 'listening')
  } catch (error) {
    console.error('Could not start test server at', origin)
    throw error
  }
  return {
    origin,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

export async function stage(run, { connectionLimit = 10 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tc-isolated-'))
  const resources = []
  const hold = (r) => {
    resources.unshift(r)
    return r
  }
  try {
    const host = await prepare(dir)
    const databaseInstance = hold(await database(dir))
    const { admin, users } = databaseInstance
    const hostPool = mysql.createPool({ ...users.test_host, connectionLimit })
    const featurePool = mysql.createPool({ ...users.test_tc, connectionLimit })
    hold({ close: () => Promise.all([hostPool.end(), featurePool.end()]) })
    await run({
      dir, testHost: users.test_host,
      host,
      admin,
      hostPool,
      featurePool,
      serve: async (app) => hold(await serve(app, dir)),
    })
  } finally {
    for (const item of resources) await item.close()
    assert.ok(normalize(dir).startsWith(join(tmpdir(), 'tc-isolated-')))
    rmSync(dir, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 })
    console.log('Staging directory removed')
  }
}
