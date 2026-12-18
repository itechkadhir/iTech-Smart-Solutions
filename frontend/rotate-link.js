import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const folder = join(homedir(), '.itech')
const file = join(folder, 'private-link.txt')
const key = randomBytes(32).toString('hex')
const sha256 = createHash('sha256').update(key).digest('hex')
const site = 'https://itech-smart-solutions.itechkadhir.workers.dev/'

mkdirSync(folder, { recursive: true, mode: 0o700 })
writeFileSync(file, site + '#access=' + key + '\n', {
  mode: 0o600,
  flag: process.argv.includes('--rotate') ? 'w' : 'wx',
})
writeFileSync(new URL('./access.json', import.meta.url), JSON.stringify({ sha256 }, null, 2) + '\n')
console.log('Private link saved outside Git at', file)
console.log('Deploy the updated frontend/access.json to activate the new link.')
