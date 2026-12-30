import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { check, digest, fields, handleError, signingConfig, text, validateSubmission } from './validation.js'
import { agreementRecipient, agreementSettings, emailReady, sendEmail } from './mail.js'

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
  const agreementSends = new Map()
  const reportNotification = () => config.preview && env.REPORT_EMAIL_ENABLED === 'true' &&
    env.REPORT_NOTIFY_FALLBACK === 'true' && !transfers.agreementOrigin()
  async function sendAgreement(target, url) {
    const settings = agreementSettings(env)
    check(emailReady(settings), 'Acknowledge email is not configured. Check SMTP settings.', 409)
    const { recipient } = target.notification ?? target.agreement
    const key = digest(recipient.toLowerCase()).toString('hex')
    const now = Date.now()
    for (const [address, until] of agreementSends) {
      if (until <= now) agreementSends.delete(address)
    }
    check(!agreementSends.has(key) && agreementSends.size < 30, 'Please wait a minute before resending.', 429)
    agreementSends.set(key, now + 60000)
    await mail(settings, target, url)
  }
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    res.locals.actor = staff(req, env)
    next()
  })
  router.consumeAgreement = transfers.consumeAgreement
  router.post('/agreement', express.json({ limit: '128kb' }), async (req, res) => {
    fields(req.body, ['draft', 'recipient', 'device'])
    const { device = false } = req.body
    check(typeof device === 'boolean')
    try {
      const { values, lines } = await req.app.locals.prepareAgreement(req.body.draft)
      const notifyOnly = env.AGREEMENT_NOTIFY_ONLY === 'true' ||
        (env.AGREEMENT_NOTIFY_FALLBACK === 'true' && !transfers.agreementOrigin())
      if (!device && config.preview && notifyOnly) {
        const recipient = agreementRecipient(req.body.recipient)
        await sendAgreement({ notification: { name: values.name, contact: values.contact, recipient } })
        // A notification issues neither a signing link nor a ticket creation proof.
        return res.type('application/x-ndjson').end(JSON.stringify({ type: 'notified' }) + '\n')
      }
      const recipient = !device && transfers.agreementOrigin()
        ? agreementRecipient(req.body.recipient ?? values.email)
        : null
      transfers.openAgreement(req.body.draft, values, lines, res, recipient, device)
    } catch (error) {
      if (error.publicMessage) check(false, error.publicMessage, error.status)
      throw error
    }
  })
  router.post('/agreement-device', express.json({ limit: '96kb', inflate: false }), async (req, res) => {
    fields(req.body, ['id', 'action', 'input'])
    const { id, action, input } = req.body
    await transfers.submitDevice(id, action, validateSubmission(action, input))
    res.sendStatus(204)
  })
  async function deliverReport(target, url) {
    const shared = env.REPORT_EMAIL_ENABLED === 'true'
    const settings = shared && !emailReady(env) ? agreementSettings(env) : env
    const origin = config.preview ? transfers.agreementOrigin() : config.origin
    const notifyOnly = reportNotification()
    check(
      (notifyOnly || !config.preview || (shared && origin && origin === env.AGREEMENT_PUBLIC_URL)) &&
        emailReady(settings),
      'Email is unavailable. Configure SMTP or use another sharing method.',
      409,
    )
    const key = digest(agreementRecipient(target.ticket.email).toLowerCase()).toString('hex')
    const now = Date.now()
    for (const [key, until] of sent) if (until <= now) sent.delete(key)
    check(!sent.has(key) && sent.size < 30, 'Please wait a minute before resending.', 429)
    sent.set(key, now + 60000)
    if (notifyOnly) return mail(settings, { reportNotification: target.ticket, report: target.report })
    check(url && origin, 'Email links need an available HTTPS signing address.', 409)
    await mail(settings, target, url)
  }

  router.invalidateReport = transfers.invalidateReport
  router.post('/report-link', express.json({ limit: '512kb', inflate: false }), async (req, res) => {
    fields(req.body, ['ticketId', 'action', 'version', 'snapshot', 'requestId'])
    const { action, version, snapshot, requestId } = req.body
    const id = text(req.body.ticketId, 100, 'a ticket ID')
    const links = transfers.reportLinks
    if (action === 'status') return res.json(await links.status(id))
    if (action === 'revoke') return res.json(await links.revoke(id, requestId))
    check(action === 'send')
    const origin = reportNotification() ? null : transfers.agreementOrigin()
    check(origin || reportNotification(), 'Email is unavailable. Configure SMTP or use another sharing method.', 409)
    res.json(await links.invite(id, version, snapshot, origin, deliverReport))
  })
  router.use(express.json({ limit: '4kb' }))
  router.post('/ticket-approval', async (req, res) => {
    fields(req.body, ['ticketId', 'version'])
    const id = text(req.body.ticketId, 100, 'a ticket ID')
    await transfers.savedTickets.invite(id, req.body.version, transfers.agreementOrigin(), sendAgreement)
    res.sendStatus(204)
  })
  router.post('/generate', async (req, res) => {
    fields(req.body, ['ticketId'])
    await transfers.open(text(req.body.ticketId, 100, 'a ticket ID'), res, reportNotification())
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
  router.post('/agreement-email', async (req, res) => {
    fields(req.body, ['id', 'token'])
    const origin = transfers.agreementOrigin()
    check(origin, 'Email links need an available HTTPS signing address.', 409)
    const { id, token } = req.body
    const target = transfers.agreementTarget(id, token)
    await sendAgreement(target, origin + '/sign/#ticket.' + token)
    res.sendStatus(204)
  })
  router.post('/email', async (req, res) => {
    fields(req.body, ['id', 'token'])
    const { id, token } = req.body
    const target = await transfers.emailTarget(id, token)
    const origin = transfers.agreementOrigin()
    await deliverReport(target, origin && origin + '/sign/#' + token)
    if (config.preview && origin && !reportNotification()) transfers.publishReport(id, origin)
    res.sendStatus(204)
  })
  router.use(handleError)
  return router
}
