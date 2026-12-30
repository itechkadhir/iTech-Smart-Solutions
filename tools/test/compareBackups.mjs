// Read only the two supplied, restore-verified, one-INSERT-per-row backups.
// Never print customer records, signatures, file contents or hashes.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'

async function snapshot(path) {
  const manifest = JSON.parse(await readFile(path + '.verified.json', 'utf8'))
  if (manifest.file !== basename(path) || !Object.keys(manifest.counts).length) {
    throw Error('Missing or invalid verification manifest')
  }
  const counts = Object.fromEntries(Object.keys(manifest.counts).map(name => [name, 0]))
  const bytes = createHash('sha256')
  const schema = createHash('sha256')
  const rows = []
  const stream = createReadStream(path)
  stream.on('data', chunk => bytes.update(chunk))
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    if (line.startsWith('--')) continue
    if (!line.startsWith('INSERT INTO ')) {
      schema.update(line + '\n')
      continue
    }
    const table = /^INSERT INTO `(\w+)` VALUES /.exec(line)?.[1]
    if (!table || !Object.hasOwn(counts, table)) throw Error('Unexpected table or dump format')
    counts[table]++
    rows.push(createHash('sha256').update(line).digest('hex'))
  }
  if (bytes.digest('hex') !== manifest.sha256 || !isDeepStrictEqual(counts, manifest.counts)) {
    throw Error('Backup contents differ from the verified manifest')
  }
  return { counts, schema: schema.digest('hex'), rows: rows.sort() }
}

const args = process.argv.slice(2)
if (args.length !== 2) throw Error('Supply two verified SQL backup paths')
const [before, after] = await Promise.all(args.map(path => realpath(path)))
if (before === after) throw Error('Supply distinct backups')
const first = await snapshot(before)
const last = await snapshot(after)
const checks = {
  schema: first.schema === last.schema,
  counts: isDeepStrictEqual(first.counts, last.counts),
  contents: isDeepStrictEqual(first.rows, last.rows),
}
console.log('Compared', Object.keys(first.counts).length, 'tables', checks)
if (!Object.values(checks).every(Boolean)) process.exitCode = 1
