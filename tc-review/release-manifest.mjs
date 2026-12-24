import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Pin the tested inputs, not private environment or access files. The staff
// portal and the API can ship from separate release directories.
const [command, path, portal, api, schemaRoot] = process.argv.slice(2)
assert.ok(['pin', 'verify'].includes(command) && path && portal && api && schemaRoot,
  'Usage: node release-manifest.mjs pin|verify manifest.json portal-root api-root schema-root')

const digest = (root, file) =>
  createHash('sha256').update(readFileSync(join(root, file))).digest('hex')
const hashes = (root, files) =>
  Object.fromEntries(files.map(file => [file, digest(root, file)]))

const manifest = {
  portal: hashes(portal, [
    'frontend/worker.js', 'frontend/wrangler.jsonc', 'frontend/dist/index.html',
    'frontend/src/CustomerMatches.jsx', 'frontend/src/NewTicket.jsx',
    'frontend/src/ProductMaster.jsx', 'frontend/src/useRecords.js',
    'frontend/src/CustomerDirectory.jsx', 'frontend/src/DeleteCustomer.jsx',
    'frontend/src/RecordActions.jsx', 'frontend/src/appUpdate.js',
  ]),
  api: hashes(api, [
    'backend/customerLookup.js', 'backend/products/master.js', 'backend/products/tickets.js',
    'backend/recordVersions.js', 'backend/server.js',
  ]),
  schema: hashes(schemaRoot, ['backend/schema.sql', 'backend/migrate.js']),
}
const html = readFileSync(join(portal, 'frontend/dist/index.html'), 'utf8')
const entries = Array.from(html.matchAll(/"\/(assets\/index-[\w-]+\.(?:js|css))"/g), match => match[1])
assert.ok(entries.some(file => file.endsWith('.js')) && entries.some(file => file.endsWith('.css')))
manifest.assets = hashes(join(portal, 'frontend/dist'), entries)

if (command === 'pin') {
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
} else {
  assert.deepEqual(manifest, JSON.parse(readFileSync(path, 'utf8')), 'Customer and ticket release mismatch')
}
console.log('Customer and ticket release manifest', command, entries.join(' '))
