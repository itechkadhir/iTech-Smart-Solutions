import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every database suite starts its own disposable database and loopback server.
// Build the signing portal outside the app so tests never replace the running site.
const tools = fileURLToPath(new URL('../', import.meta.url))
const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url))
const signing = mkdtempSync(join(tmpdir(), 'itech-p86-signing-'))
const env = { ...process.env, EMAIL_DEV: '0', ITECH_TEST_SIGNING_ROOT: signing }
const localWorker = process.argv.includes('--local-worker')
if (localWorker) env.ITECH_TEST_WORKER = '1'
for (const key of Object.keys(env)) {
  if (/(_SCREEN|_SCREENSHOTS|^SMTP_|^AGREEMENT_SMTP_)/.test(key)) delete env[key]
}

const suites = [
  ['products'], ['recordProtection'], ['p2', '--p4'], ['run'], ['ticketRequests'], ['regressions'],
  ['signing'], ['serviceCallWorkflow'], ['productReceipt'], ['amcReceipt'], ['warranty'],
  ['signingTerms'], ['reportEmail'], ['reportEmail', '--amc'], ['serviceReportPdf'],
  ['deliveryChallan'], ['projectChallans'], ['quotationEmail'], ['quotationLinks'], ['quotationPdf'],
]
if (localWorker) suites.push(['amc'], ['amcRegistration'], ['amcHistory'], ['quotationHistory'], ['customerDeletion'])

function run(cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('close', code => resolve(code === 0))
  })
}

const failures = []
async function worker(queue) {
  while (queue.length) {
    const [name, ...args] = queue.shift()
    const label = [name, ...args].join(' ')
    console.log('START', label)
    const ok = await run(tools, ['test/' + name + '.mjs', ...args]).catch(error => {
      console.error(error.message)
      return false
    })
    if (!ok) failures.push(label)
    console.log(ok ? 'SUITE PASS' : 'SUITE FAIL', label)
  }
}

try {
  const built = await run(frontend, [
    'node_modules/vite/bin/vite.js', 'build', '--config', 'vite.sign.config.js',
    '--outDir', signing, '--configLoader', 'runner',
  ])
  if (!built) throw Error('Test signing page build failed')
  const queue = [...suites]
  await Promise.all([worker(queue), worker(queue)])
  console.log(localWorker ? 'Local Worker suites passed' : 'P8.6 suites passed', suites.length - failures.length, 'of', suites.length)
  if (failures.length) {
    console.error('Failed suites', failures.join(', '))
    process.exitCode = 1
  }
} finally {
  rmSync(signing, { recursive: true, force: true, maxRetries: 3 })
}
