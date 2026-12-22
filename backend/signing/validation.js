import { createHash } from 'node:crypto'

export { consent } from '../../frontend/src/signing/consent.js'
export const invalid = 'This signing link is invalid or no longer available.'
export const digest = (value) => createHash('sha256').update(value).digest()
export const decode = (value) => (typeof value === 'string' ? JSON.parse(value) : value)

export function check(condition, message = invalid, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { safe: true, status })
}

export function tokenHash(token) {
  check(typeof token === 'string' && /^[\w-]{43}$/.test(token))
  return digest(token)
}

export function text(value, max, label, required = true) {
  check(
    typeof value === 'string' &&
      value.isWellFormed() &&
      value.length <= max &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) &&
      (!required || value.trim()),
    'Enter ' + label + ' (up to ' + max + ' characters).',
  )
  return value.trim()
}

export function fields(body, keys) {
  check(
    body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      Object.keys(body).every((key) => keys.includes(key)),
    'Invalid request fields.',
  )
}

// The only accepted drawing format is bounded vector strokes on a 900 × 300 surface.
// No image files, SVG markup, URLs or arbitrary data URIs are decoded.
export function validateInk(strokes) {
  const message = 'Draw a clear signature in the box before submitting.'
  check(Array.isArray(strokes) && strokes.length > 0 && strokes.length <= 100, message)
  let count = 0
  let length = 0
  for (const stroke of strokes) {
    check(Array.isArray(stroke) && stroke.length >= 2, message)
    count += stroke.length
    check(count <= 6000, 'Signature too complex. Clear and try again.')
    let previous
    for (const point of stroke) {
      check(
        Array.isArray(point) &&
          point.length === 2 &&
          point.every((n, i) => Number.isInteger(n) && n >= 0 && n <= (i ? 300 : 900)),
        message,
      )
      if (previous) length += Math.hypot(point[0] - previous[0], point[1] - previous[1])
      previous = point
    }
  }
  check(length >= 20, message)
  return strokes
}

export function validateSubmission(action, body) {
  if (action === 'correct') {
    fields(body, ['reason'])
    return { reason: text(body.reason, 2000, 'a correction reason') }
  }
  check(action === 'sign')
  fields(body, ['name', 'remarks', 'consent', 'strokes', 'rating'])
  check(body.consent === true, 'Confirm your consent before submitting.')
  const { rating } = body
  check(rating === undefined || [1, 2, 3, 4, 5].includes(rating), 'Choose 1 to 5 stars.')
  return {
    ...(rating !== undefined && { rating }),
    name: text(body.name, 120, 'your full name'),
    remarks: text(body.remarks ?? '', 2000, 'remarks', false),
    strokes: validateInk(body.strokes),
  }
}

export function signingConfig(env) {
  const url = new URL(env.PUBLIC_APP_URL)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const preview = local && env.SIGNING_LOCAL_ONLY === 'true'
  if (
    url.origin === env.SIGNING_STAFF_ORIGIN ||
    url.origin !== env.PUBLIC_APP_URL ||
    (!preview &&
      (url.protocol !== 'https:' ||
        local ||
        url.hostname.endsWith('.localhost') ||
        !url.hostname.includes('.') ||
        /^\d+\./.test(url.hostname)))
  ) {
    throw Error(
      'Set PUBLIC_APP_URL to the dedicated HTTPS signing origin without a trailing slash',
    )
  }
  const hours = Number(env.SIGNING_HOURS ?? 48)
  if (!Number.isInteger(hours) || hours < 1 || hours > 720)
    throw Error('Invalid SIGNING_HOURS')
  return { origin: url.origin, hours, preview }
}

export function handleError(error, req, res, next) {
  if (res.headersSent) return next(error)
  const status = error.safe
    ? error.status
    : error.status === 413
      ? 413
      : error.status === 400
        ? 400
        : 503
  const message = error.safe
    ? error.message
    : status === 413
      ? 'Request too large.'
      : 'Unable to process this request. Please try again.'
  res.status(status).json({ error: message })
}
