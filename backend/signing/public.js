import { createHmac, timingSafeEqual } from 'node:crypto'
import express from 'express'
import { fileURLToPath } from 'node:url'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { check, fields, handleError, validateSubmission } from './validation.js'

const site = fileURLToPath(new URL('../../frontend/tmp/signing/', import.meta.url))

export async function signingAssetsReady(root = site) {
  const html = await readFile(join(root, 'sign.html'), 'utf8')
  const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[\w.-]+)"/g)]
  if (!assets.some(([, path]) => path.endsWith('.js'))) return false
  await Promise.all(assets.map(([, path]) => access(join(root, path))))
  return true
}

function clientBucket(req, secret, now) {
  const value = req.get('X-Signing-Bucket')
  if (!secret || secret.length < 32 || !value || req.ip !== '127.0.0.1') return req.ip
  const match = /^(\d{1,10})\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(value)
  if (!match || Math.abs(Math.floor(now / 60000) - Number(match[1])) > 1) return req.ip
  const expected = createHmac('sha256', secret).update('bucket:' + match[1] + '.' + match[2]).digest()
  return timingSafeEqual(expected, Buffer.from(match[3], 'hex')) ? match[2] : req.ip
}

function limit(secret) {
  // Do not trust a caller-supplied forwarding header. Bound both memory and total work.
  const attempts = new Map()
  let reset = 0
  let total = 0
  return (req, res, next) => {
    const now = Date.now()
    if (now >= reset) {
      reset = now + 60000
      attempts.clear()
      total = 0
    }
    const client = clientBucket(req, secret, now)
    const count = (attempts.get(client) ?? 0) + 1
    if (total >= 600 || count > 60) {
      res.set('Retry-After', String(Math.ceil((reset - now) / 1000)))
      return res.status(429).json({ error: 'Please wait a minute before trying again.' })
    }
    total++
    attempts.set(client, count)
    next()
  }
}

function validate(action, body) {
  if (action === 'review') return fields(body, ['token'])
  const { token, ...input } = body ?? {}
  check(typeof token === 'string')
  return validateSubmission(action, input)
}

// A separate listener: no staff middleware, private assets, preview, or dashboard fallback.
export function publicSite(transfers, config, root = site) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    })
    next()
  })
  app.get('/sign', (req, res) => res.sendFile(join(root, 'sign.html')))
  app.use(
    '/assets',
    express.static(join(root, 'assets'), { index: false, redirect: false }),
  )
  app.post(
    '/sign/:action',
    limit(config.proxyKey),
    (req, res, next) => {
      check(
        req.get('origin') === config.origin &&
          req.is('application/json') &&
          ['review', 'correct', 'sign'].includes(req.params.action),
        'Invalid request.',
        403,
      )
      next()
    },
    express.json({ limit: '96kb', inflate: false }),
    async (req, res) => {
      const input = validate(req.params.action, req.body)
      res.json(await transfers.customer(req.params.action, req.body.token, input))
    },
  )
  app.use((req, res) => res.sendStatus(404))
  app.use(handleError)
  return app
}
