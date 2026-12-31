import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

// The installed service also reads .env. Only reuse the database settings.
const config = parseEnv(readFileSync(new URL('./.env', import.meta.url), 'utf8'))
if (config.DB_HOST !== '127.0.0.1' || config.DB_PORT !== '3306' ||
    config.DB_NAME !== 'itech_service' || !config.DB_USER || !config.DB_PASSWORD) {
  throw Error('Expected the local iTech database in backend/.env')
}
if (process.send && (!config.TC_DB_USER || !config.TC_DB_PASSWORD)) {
  throw Error('Expected the local Tasks and Calendar account')
}
for (const name of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD',
  'TC_DB_USER', 'TC_DB_PASSWORD', 'TC_ENABLED', 'TC_R2_ENABLED', 'TC_R2_SHARED_DEV']) {
  if (config[name] !== undefined) process.env[name] = config[name]
  else delete process.env[name]
}

// Keep the development sender independent of the installed service.
const mailFile = new URL('./.env.mail.local', import.meta.url)
if (existsSync(mailFile)) {
  const mail = parseEnv(readFileSync(mailFile, 'utf8'))
  for (const key of ['AGREEMENT_SMTP_HOST', 'AGREEMENT_SMTP_PORT', 'AGREEMENT_SMTP_USER', 'AGREEMENT_SMTP_PASS']) {
    if (mail[key] !== undefined) process.env[key] = mail[key]
  }
}

const signingFile = new URL('./.env.signing.local', import.meta.url)
const signing = existsSync(signingFile) ? parseEnv(readFileSync(signingFile, 'utf8')) : {}

Object.assign(process.env, {
  PORT: '3101',
  ITECH_NETWORK_BRIDGE: '1',
  ITECH_DEMO_BRIDGE: existsSync(new URL('../tools/.stage/demo-enabled', import.meta.url)) ? '1' : '0',
  SIGNING_ENABLED: 'true',
  SIGNING_PORT: '3112',
  PUBLIC_APP_URL: 'http://127.0.0.1:3112',
  SIGNING_LOCAL_ONLY: 'true',
  SIGNING_STAFF_ORIGIN: 'http://127.0.0.1:5173',
  SIGNING_STAFF_KEY: '',
  AGREEMENT_PUBLIC_URL: (signing.AGREEMENT_PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  AGREEMENT_PORT: '3113',
  AGREEMENT_NOTIFY_FALLBACK: 'true',
  REPORT_EMAIL_ENABLED: 'true',
  REPORT_NOTIFY_FALLBACK: 'true',
  AGREEMENT_TEST_ORIGIN: '',
  AGREEMENT_WIFI_IP: '',
})

if (process.send) process.once('disconnect', () => process.exit())
await import('./server.js')
