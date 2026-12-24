import { randomUUID, timingSafeEqual } from 'node:crypto'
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

// Separate quotas for agreements and reports. Retain only a recipient hash,
// attempt ID and delivery state. Never repeat a send automatically.
export function emailAttempts(clock = Date.now) {
  const recipients = new Map()
  const starts = []
  return async function deliver(res, address, send, verifyLink) {
    const key = digest(address.toLowerCase()).toString('hex')
    const now = clock()
    while (starts.length && starts[0] <= now - 60000) starts.shift()
    for (const [id, attempt] of recipients) {
      if (attempt.until <= now) recipients.delete(id)
    }
    const previous = recipients.get(key)
    if (previous || starts.length >= 30) {
      const until = Math.max(previous?.until ?? 0, starts.length >= 30 ? starts[0] + 60000 : 0)
      const seconds = Math.ceil((until - now) / 1000)
      res.set('Retry-After', String(seconds))
      if (previous) res.set('X-Mail-Attempt', previous.id)
      const state = previous?.state ?? 'Email limit reached.'
      check(false, state + ' Retry in ' + seconds + (seconds === 1 ? ' second.' : ' seconds.'), 429)
    }
    starts.push(now)
    const attempt = { id: randomUUID(), state: 'Email in progress.', until: now + 60000 }
    res.set('X-Mail-Attempt', attempt.id)
    recipients.set(key, attempt)
    let unknown = false
    try {
      await send()
      attempt.state = 'Accepted by the mail server. Delivery is not confirmed.'
    } catch (error) {
      if (error.rejected) {
        attempt.until = clock() + 10000
        attempt.state = 'Email rejected. Check the address and SMTP settings.'
        res.set('Retry-After', '10')
        check(false, attempt.state + ' Retry in 10 seconds.', 502)
      }
      unknown = true
      attempt.state = 'Email acceptance is unknown. Check with the customer before resending.'
    }
    attempt.until = clock() + 60000
    // An uncertain send may still reach the recipient. Keep its link usable
    // only if the same signing session and report are still valid.
    try {
      await verifyLink()
    } catch {
      check(false, attempt.state + ' The link is no longer available. Check the signing status.', 409)
    }
    if (unknown) {
      res.set('Retry-After', '60')
      check(false, attempt.state + ' Retry in 60 seconds.', 502)
    }
  }
}

export function staffRoutes(transfers, env, mail = sendEmail) {
  const router = express.Router()
  const config = signingConfig(env)
  const sent = emailAttempts()
  const agreementSends = emailAttempts()
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    res.locals.actor = staff(req, env)
    next()
  })
  router.reserveAgreement = transfers.reserveAgreement
  router.savedCorrection = transfers.savedCorrection
  router.reportCorrection = transfers.reportCorrection
  router.post('/agreement', express.json({ limit: '128kb' }), async (req, res) => {
    if (req.body?.resume !== undefined) {
      fields(req.body, ['id', 'resume'])
      return transfers.resumeAgreement(req.body.id, req.body.resume, res)
    }
    fields(req.body, ['draft', 'existing', 'recipient', 'device', 'resumable', 'saveOnEmail'])
    const { draft, existing, device = false, resumable = false, saveOnEmail = false } = req.body
    check(typeof saveOnEmail === 'boolean' && (!saveOnEmail || (!device && !resumable)))
    check(typeof resumable === 'boolean' && (!resumable || (draft && !device)))
    check((draft === undefined) !== (existing === undefined), 'Select one ticket.')
    check(typeof device === 'boolean')
    try {
      const remote = !device && transfers.agreementOrigin()
      const create = saveOnEmail && Boolean(remote) && !existing
      let recipient
      if (create) {
        recipient = agreementRecipient(req.body.recipient ?? draft.email)
        check(emailReady(agreementSettings(env)), 'Customer acknowledgement email is not configured. Check SMTP settings.', 409)
      }
      const release = create ? transfers.reserveSlot() : null
      let prepared
      try {
        prepared = existing === undefined
          ? await req.app.locals.prepareAgreement(draft, create)
          : await transfers.prepareSavedAgreement(existing)
      } finally {
        release?.()
      }
      const { values, lines, savedTicket } = prepared
      if (remote && !create) recipient = agreementRecipient(req.body.recipient ?? values.email)
      await transfers.openAgreement(draft ?? values, values, lines, res, {
        recipient, device, existing: savedTicket ?? existing, resumable, savedTicket,
        durable: Boolean(remote && (savedTicket || existing)),
      })
    } catch (error) {
      if (saveOnEmail && error.code === 'ER_DUP_ENTRY') check(false, 'This job number is already in use.', 409)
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
  router.use(express.json({ limit: '4kb' }))
  router.post('/generate', async (req, res) => {
    fields(req.body, ['ticketId'])
    await transfers.open(text(req.body.ticketId, 100, 'a ticket ID'), res)
  })
  router.post('/ack', async (req, res) => {
    fields(req.body, ['id', 'nonce', 'version'])
    const version = await transfers.acknowledge(req.body.id, req.body.nonce, req.body.version)
    if (version) res.set('X-Record-Version', version)
    res.sendStatus(204)
  })
  router.post('/revoke', async (req, res) => {
    fields(req.body, ['id'])
    await transfers.revoke(req.body.id)
    res.sendStatus(204)
  })
  router.post('/agreement-email', async (req, res) => {
    fields(req.body, ['id', 'token'])
    const settings = agreementSettings(env)
    const origin = transfers.agreementOrigin()
    check(origin, 'Email links need an available HTTPS signing address.', 409)
    check(emailReady(settings), 'Customer acknowledgement email is not configured. Check SMTP settings.', 409)
    const { id, token } = req.body
    const target = await transfers.agreementTarget(id, token)
    const prefix = target.agreement.existing ? 'approval.' : 'ticket.'
    await agreementSends(res, target.agreement.recipient,
      () => transfers.deliverLink(id, () => mail(settings, target, origin + '/sign/#' + prefix + token)),
      () => transfers.agreementTarget(id, token))
    res.sendStatus(204)
  })
  router.post('/email', async (req, res) => {
    fields(req.body, ['id', 'token'])
    const shared = env.REPORT_EMAIL_ENABLED === 'true'
    const settings = shared && !emailReady(env) ? agreementSettings(env) : env
    const origin = config.preview ? transfers.agreementOrigin() : config.origin
    check(
      (!config.preview || (shared && origin && origin === env.AGREEMENT_PUBLIC_URL)) &&
        emailReady(settings),
      'Email is unavailable. Configure SMTP or use another sharing method.',
      409,
    )
    const { id, token } = req.body
    const target = await transfers.emailTarget(id, token)
    await sent(res, agreementRecipient(target.ticket.email),
      () => transfers.deliverLink(id, () => mail(settings, target, origin + '/sign/#' + token)),
      async () => {
        await transfers.emailTarget(id, token)
        if (config.preview) transfers.publishReport(id, origin)
      })
    res.sendStatus(204)
  })
  router.use(handleError)
  return router
}
