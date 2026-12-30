import express from 'express'
import { isIP } from 'node:net'
import { readFileSync } from 'node:fs'

const host = 'staff.itech.invalid'
const prefix = '/_itech-staff/v1'
const origin = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
const file = new URL('./.env.network.local', import.meta.url)

function configuredAddress() {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

// The private VPC connection lands on the same loopback-only listener as Vite.
// Require both the reserved host and path. Never trust a browser's IP header.
export function withNetwork(localApp, signingSite, address = configuredAddress) {
  const gateway = express()
  gateway.disable('x-powered-by')
  gateway.use((req, res, next) => {
    const staff = req.hostname === host
    const reserved = req.url.startsWith('/_itech-staff')
    if (!staff && !reserved) return localApp(req, res)
    res.set('Cache-Control', 'private, no-store')
    if (!staff || !req.url.startsWith(prefix + '/') || req.socket.remoteAddress !== '127.0.0.1') {
      return res.sendStatus(404)
    }
    const allowed = address()
    const source = req.get('X-iTech-Edge-Address')
    // Only an explicit local setting opens the development portal to all networks.
    // A missing or invalid setting must still disable hosted access.
    if (!isIP(source ?? '') || (allowed !== 'all-networks' && source !== allowed)) {
      return res.sendStatus(403)
    }
    const from = req.get('Origin')
    if ((from !== undefined && from !== origin) ||
        (req.method !== 'GET' && (from !== origin || req.get('Sec-Fetch-Site') !== 'same-origin'))) {
      return res.sendStatus(403)
    }
    delete req.headers['x-itech-edge-address']
    res.set('X-iTech-Bridge', 'staff-v1')
    next()
  })
  gateway.use(prefix, (req, res) => {
    if (req.path === '/access' && req.method === 'GET') return res.status(204).end()
    if (req.path.startsWith('/api/')) {
      // Dispatch exactly like the local portal after validating the original
      // HTTPS origin. Keep record versions, CSRF, session and signing checks.
      req.headers.host = '127.0.0.1:3101'
      if (req.headers.origin) req.headers.origin = 'http://127.0.0.1:5173'
      return localApp(req, res)
    }
    if (signingSite && /^\/(?:sign(?:\/|$)|assets\/)/.test(req.path)) {
      if (req.headers.origin) req.headers.origin = 'http://127.0.0.1:3112'
      return signingSite(req, res)
    }
    res.sendStatus(404)
  })
  return gateway
}
