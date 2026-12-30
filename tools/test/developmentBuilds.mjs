import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// Match the frontend CLI's working directory so generated chunk names agree.
process.chdir(fileURLToPath(new URL('../../frontend/', import.meta.url)))
const { build } = await import('../../frontend/node_modules/vite/dist/node/index.js')
for (const [task, config, folder] of [
  ['build', 'vite.config.js', 'dist'],
  ['build:signing', 'vite.sign.config.js', 'tmp/signing'],
]) {
  // Build in memory. Never clear a running site's files or reject older
  // hashed scripts retained for customers with an open signing session.
  const result = await build({
    configFile: config, logLevel: 'error', build: { write: false },
  })
  const files = [result].flat().flatMap(bundle => bundle.output)
  const differences = []
  for (const file of files) {
    const expected = Buffer.from(file.type === 'chunk' ? file.code : file.source)
    try {
      if (readFileSync(join(folder, file.fileName)).equals(expected)) continue
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    differences.push(file.fileName)
  }
  if (!files.length || differences.length) {
    throw Error(`${folder} is missing or stale. Check frontend ${task} output. Files: ${differences.join(', ')}`)
  }
  console.log('PASS', folder, files.length, 'generated files match the current source')
}
