// Opt-in drill for two trusted local BackupNow snapshots. No application listener,
// network database connection, external signing or customer data in the output.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { decode, validateInk } from '../../backend/signing/validation.js'
import { digest, verifyBackup } from '../verify-backup.mjs'

const { PDFDocument } = createRequire(new URL('../../backend/package.json', import.meta.url))('pdf-lib')
const documents = {
  amc_contracts: ['customerInk', 'authorizedInk'],
  product_receipts: ['customerInk', 'engineerInk'],
  delivery_challans: ['receiverInk', 'deliveryInk'],
  project_delivery_challans: ['receiverInk', 'deliveryInk'],
}

class IntegrityError extends Error {}

function requireMatch(condition, message) {
  if (!condition) throw new IntegrityError(message)
}

async function audit(connection, tables) {
  const [[server]] = await connection.query('SELECT DATABASE() db, @@skip_networking isolated')
  requireMatch(server.db === 'verification' && server.isolated === 1, 'Unexpected restore target')
  const stats = { tables: tables.length, rows: 0, documents: 0, signatures: 0, pdfs: 0 }
  const fingerprints = {}
  const ink = signature => {
    if (!signature) return
    validateInk(signature.strokes)
    stats.signatures++
  }
  for (const table of tables) {
    // Hash raw field bytes, including nulls, binary PDFs, dates and decimal values.
    const [rows] = await connection.query({
      sql: 'SELECT * FROM ??', values: [table], rowsAsArray: true,
      typeCast: field => field.buffer(),
    })
    stats.rows += rows.length
    fingerprints[table] = rows.map(row => {
      const hash = createHash('sha256')
      for (const field of row) {
        if (field === null) hash.update('null:')
        else hash.update(field.length + ':').update(field)
      }
      return hash.digest('hex')
    }).sort()
  }
  for (const table of ['ticket_signatures', 'ticket_approvals', 'ticket_engineer_signatures']) {
    const [rows] = await connection.query('SELECT * FROM ??', [table])
    for (const row of rows) {
      if (table === 'ticket_engineer_signatures') ink(decode(row.signature))
      else if (row.signedAt || row.strokes) {
        requireMatch(row.signedAt && row.strokes, 'Incomplete ticket signature')
        ink({ strokes: decode(row.strokes) })
      }
    }
  }
  for (const [table, roles] of Object.entries(documents)) {
    const [rows] = await connection.query('SELECT details, signedPdf FROM ??', [table])
    for (const row of rows) {
      const details = decode(row.details)
      stats.documents++
      for (const role of roles) ink(details[role])
      const signed = roles.every(role => details[role])
      requireMatch(signed === (row.signedPdf !== null), 'Signed PDF and signatures disagree in ' + table)
      if (signed) {
        const pdf = await PDFDocument.load(row.signedPdf, { updateMetadata: false, throwOnInvalidObject: true })
        requireMatch(pdf.getPageCount() > 0, 'Empty signed PDF in ' + table)
        stats.pdfs++
      }
    }
  }
  for (const table of ['quotation_records', 'service_reports']) {
    const [rows] = await connection.query('SELECT details FROM ??' +
      (table === 'quotation_records' ? ' WHERE revision > 0' : ''), [table])
    for (const row of rows) {
      const details = decode(row.details)
      stats.documents++
      ink(details.signature)
      ink(details.signatures?.customer)
      ink(details.signatures?.engineer)
    }
  }
  if (tables.includes('quotations')) {
    const [rows] = await connection.query('SELECT products FROM quotations')
    for (const row of rows) {
      requireMatch(Array.isArray(decode(row.products)), 'Invalid earlier quotation')
      stats.documents++
    }
  }
  return { fingerprints, stats }
}

async function restore(file) {
  const manifest = JSON.parse(await readFile(file + '.verified.json', 'utf8'))
  const matches = async () => manifest.file === basename(file) && manifest.sha256 === await digest(file)
  requireMatch(await matches(), 'Backup failed the manifest check')
  let result
  const tables = Object.keys(manifest.counts)
  const counts = await verifyBackup(file, dirname(file), tables, 'utf8mb4_unicode_ci',
    async db => { result = await audit(db, tables) })
  requireMatch(isDeepStrictEqual(counts, manifest.counts) && await matches(), 'Restore or checksum mismatch')
  return result
}

async function main() {
  const args = process.argv.slice(2)
  requireMatch(args.length === 2, 'Supply two local BackupNow paths')
  const paths = await Promise.all(args.map(file => realpath(file)))
  const root = await realpath('D:/iTech-Local-Safety')
  for (const path of paths) {
    requireMatch(dirname(path) === root && /^itech_service-\d{4}-\d\d-\d\d-[a-f0-9-]{36}\.sql$/.test(basename(path)),
      'Expected a local safety backup')
  }
  requireMatch(paths[0] !== paths[1], 'Supply two distinct backup files')
  const before = await restore(paths[0])
  console.log('PASS isolated restore 1', before.stats)
  const after = await restore(paths[1])
  console.log('PASS isolated restore 2', after.stats)
  const tables = new Set([...Object.keys(before.fingerprints), ...Object.keys(after.fingerprints)])
  const changes = [...tables].filter(table =>
    !isDeepStrictEqual(before.fingerprints[table], after.fingerprints[table]))
  if (changes.length) console.log('Restored tables with row differences:', changes.join(', '))
  const compare = fileURLToPath(new URL('./compareBackups.mjs', import.meta.url))
  execFileSync(process.execPath, [compare, ...paths], { windowsHide: true, stdio: 'inherit' })
  requireMatch(isDeepStrictEqual(before, after), 'Restored records differ')
  console.log('PASS matching isolated restores, record bytes, signature shapes and saved PDFs')
}

main().catch(error => {
  // Avoid echoing SQL, parser excerpts, file paths or stored customer data.
  console.error('Restore integrity check failed:', error instanceof IntegrityError ? error.message : error.code ?? error.name)
  process.exitCode = 1
})
