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

const p2c = process.argv.includes('--p2c')
const p3e = process.argv.includes('--p3e')
const pricingAndImports = [
  ['quotationAccuracy'], ['customerImportRollback'], ['quotationEmail'], ['customerImportAccuracy'],
  ['quotationPdf'], ['customerWorkbook'], ['quotationHistory'], ['quotationLinks'], ['quotationIdentity'],
  ['p2', '--p4'], ['regressions'], ['customerDeletion'], ['recordProtection'], ['run'],
  ['approvalProtection'], ['ticketCharges'], ['exactTicket'], ['amcSync'], ['amcRenewalProtection'],
]
const workflows = [
  ['products'], ['recordProtection'], ['p2', '--p4'], ['run'], ['ticketRequests'], ['regressions'],
  ['signing'], ['serviceCallWorkflow'], ['productReceipt'], ['amcReceipt'], ['warranty'],
  ['signingTerms'], ['reportEmail'], ['reportEmail', '--amc'], ['serviceReportPdf'],
  ['deliveryChallan'], ['projectChallans'], ['quotationEmail'], ['quotationLinks'], ['quotationPdf'],
]
if (localWorker) workflows.push(['amc'], ['amcRegistration'], ['amcHistory'], ['quotationHistory'], ['customerDeletion'])

// Exercise the P3 changes together with earlier business workflows. A suite
// with different arguments (e.g. AMC report email) is a separate check.
const taskChecks = [
  ['taskReliability'], ['calendarValidation'], ['dashboardMidnight'], ['taskStorage'],
  ['taskAccessibility'], ['p3'], ['ticketApproval'],
]
const p5e = process.argv.includes('--p5e')
const recovery = [
  ['recovery'], ['ticketRetry'], ['ticketSubmissions'], ['recordProtection'], ['quotationIdentity'], ['approvalProtection'], ['ticketApproval'],
  ['taskReliability'], ['taskStorage'], ['customerImportRollback'], ['customerDeletion'], ['products'],
  ['amcRenewalProtection'], ['productReceipt'], ['deliveryChallan'], ['projectChallans'], ['serviceReportPdf'],
]
const p5d = process.argv.includes('--p5d')
const responsive = [
  ['responsive'], ['taskAccessibility'], ['calendarValidation'], ['products'], ['ticketRequests'],
  ['amcHistory'], ['quotationHistory'], ['signingTerms'], ['serviceReportPdf'], ['regressions'],
]
const p5c = process.argv.includes('--p5c')
const documents = [
  ['ticketRequests'], ['ticketApproval'], ['emailJourney'], ['serviceReportPdf'], ['approvalProtection'],
  ['quotationPdf'], ['quotationHistory'], ['quotationLinks'], ['quotationEmail'],
  ['productReceipt'], ['warranty'], ['amcReceipt'], ['deliveryChallan'], ['projectChallans'],
  ['amc'], ['amcHistory'], ['reportEmail'], ['reportEmail', '--amc'],
]
delete env.ITECH_TEST_PDFS
if (p5c) env.ITECH_TEST_PDFS = mkdtempSync(join(tmpdir(), 'itech-p5c-'))
const p5b = process.argv.includes('--p5b')
const emailAndSigning = [
  ['emailJourney'],
  ['ticketApproval'], ['approvalProtection'], ['signing'], ['signingTerms'],
  ['warranty'], ['quotationEmail'], ['productReceipt'], ['amcReceipt'],
  ['reportEmail'], ['reportEmail', '--amc'], ['serviceCallWorkflow'],
]
const suites = p5e ? recovery : p5d ? responsive : p5c ? documents : p5b ? emailAndSigning : p3e
  ? [...new Map([...taskChecks, ...pricingAndImports, ...workflows]
      .map(args => [JSON.stringify(args), args])).values()]
  : p2c ? pricingAndImports : workflows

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
  if (p5c && !failures.length) {
    const ok = await run(tools, ['test/documentPages.mjs', env.ITECH_TEST_PDFS])
    if (!ok) {
      console.error('PDF verification failed')
      process.exitCode = 1
    }
  }
  const label = p5e ? 'P5-E' : p5d ? 'P5-D' : p5c ? 'P5-C' : p5b ? 'P5-B' : p3e ? 'P3-E' : p2c ? 'P2-C' : localWorker ? 'Local Worker' : 'P8.6'
  console.log(label + ' suites passed', suites.length - failures.length, 'of', suites.length)
  if (failures.length) {
    console.error('Failed suites', failures.join(', '))
    process.exitCode = 1
  }
} finally {
  if (p5c) {
    if (process.argv.includes('--keep-pdfs')) console.log('Synthetic PDFs:', env.ITECH_TEST_PDFS)
    else rmSync(env.ITECH_TEST_PDFS, { recursive: true, force: true, maxRetries: 3 })
  }
  rmSync(signing, { recursive: true, force: true, maxRetries: 3 })
}
