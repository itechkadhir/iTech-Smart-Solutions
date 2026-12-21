import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { check, digest, fields, handleError, signingConfig, text } from './validation.js'
import { emailReady, sendEmail } from './mail.js'

function staff(req, env) {
  const key = env.SIGNING_STAFF_KEY
  if (
    key &&
    key.length >= 32 &&
    timingSafeEqual(digest(key), digest(req.get('X-Signing-Key') ?? ''))
  ) {
    return 'private-link staff'
  }
  const local = env.SIGNING_STAFF_ORIGIN
  check(
    /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(local) &&
      req.get('origin') === local &&
      req.get('X-Signing-Intent') === 'staff' &&
      req.get('Sec-Fetch-Site') === 'same-origin',
    'Staff access required.',
    403,
  )
  return 'local staff'
}

export function staffRoutes(transfers, env, mail = sendEmail) {
  const router = express.Router()
  const config = signingConfig(env)
  const sent = new Map()
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    res.locals.actor = staff(req, env)
    next()
  })
  router.use(express.json({ limit: '4kb' }))
  router.post('/generate', async (req, res) => {
    fields(req.body, ['ticketId'])
    await transfers.open(text(req.body.ticketId, 100, 'a ticket ID'), res)
  })
  router.post('/ack', (req, res) => {
    fields(req.body, ['id', 'nonce'])
    transfers.acknowledge(req.body.id, req.body.nonce)
    res.sendStatus(204)
  })
  router.post('/revoke', (req, res) => {
    fields(req.body, ['id'])
    transfers.revoke(req.body.id)
    res.sendStatus(204)
  })
  router.post('/email', async (req, res) => {
    fields(req.body, ['id', 'token'])
    check(
      !config.preview && emailReady(env),
      'Email is unavailable. Configure SMTP or use another sharing method.',
      409,
    )
    const id = req.body.id
    const target = await transfers.emailTarget(id, req.body.token)
    const now = Date.now()
    for (const [key, until] of sent) if (until <= now) sent.delete(key)
    check(!sent.has(id) && sent.size < 30, 'Please wait a minute before resending.', 429)
    sent.set(id, now + 60000)
    await mail(env, target, config.origin + '/sign/#' + req.body.token)
    res.sendStatus(204)
  })
  router.use(handleError)
  return router
}
