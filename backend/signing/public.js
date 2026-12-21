import express from 'express'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { check, fields, handleError, text, validateInk } from './validation.js'

const site = fileURLToPath(new URL('../../frontend/tmp/signing/', import.meta.url))

function limit() {
  // Do not trust a caller-supplied forwarding header. Bound both memory and total work.
  const attempts = new Map()
  let reset = 0
  let total = 0
  return (req, res, next) => {
    if (Date.now() >= reset) {
      reset = Date.now() + 60000
      attempts.clear()
      total = 0
    }
    const count = (attempts.get(req.ip) ?? 0) + 1
    if (++total > 600 || count > 60) {
      return res.status(429).json({ error: 'Please wait a minute before trying again.' })
    }
    attempts.set(req.ip, count)
    next()
  }
}

function validate(action, body) {
  if (action === 'review') return fields(body, ['token'])
  if (action === 'correct') {
    fields(body, ['token', 'reason'])
    return { reason: text(body.reason, 2000, 'a correction reason') }
  }
  check(action === 'sign')
  fields(body, ['token', 'name', 'remarks', 'consent', 'strokes'])
  check(body.consent === true, 'Confirm your consent before submitting.')
  return {
    name: text(body.name, 120, 'your full name'),
    remarks: text(body.remarks ?? '', 2000, 'remarks', false),
    strokes: validateInk(body.strokes),
  }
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
    limit(),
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
