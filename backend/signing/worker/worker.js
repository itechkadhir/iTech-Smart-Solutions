const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

function failure(status, error) {
  return Response.json({ error }, { status, headers })
}

// Only the edge-supplied address contributes to the bucket. Never forward it,
// or a caller's bucket header, to the private origin.
async function actionHeaders(request, origin, secret) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  const address = request.headers.get('CF-Connecting-IP')
  if (!address || !secret || secret.length < 32) return headers
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  async function sign(value) {
    const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
  }
  const minute = Math.floor(Date.now() / 60000)
  const bucket = await sign('client:' + address)
  const value = minute + '.' + bucket
  headers['X-Signing-Bucket'] = value + '.' + await sign('bucket:' + value)
  return headers
}

export default {
  async fetch(request, env) {
    const { protocol, origin, pathname } = new URL(request.url)
    const read = request.method === 'GET' || request.method === 'HEAD'
    const page = read && /^\/sign\/?$/.test(pathname)
    const asset = read && /^\/assets\/[\w-]+\.(js|css|png|woff2)$/.test(pathname)
    const action = request.method === 'POST' && /^\/sign\/(review|sign|correct)$/.test(pathname)
    if (!page && !asset && !action) return failure(404, 'Not found.')
    if (protocol !== 'https:') return failure(403, 'Use the HTTPS signing link.')

    if (action) {
      if (request.headers.get('Origin') !== origin ||
          !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
        return failure(403, 'Invalid request.')
      }
      if (Number(request.headers.get('Content-Length')) > 96 * 1024) {
        return failure(413, 'Signature too large.')
      }
    }

    // This binding reaches only the ticket agreement listener. Do not forward
    // cookies, authorization, arbitrary headers or the query string.
    try {
      const response = await env.AGREEMENTS.fetch('http://127.0.0.1:3013' + pathname, {
        method: request.method,
        headers: action ? await actionHeaders(request, origin, env.SIGNING_PROXY_KEY) : {},
        body: action ? request.body : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(25000),
      })
      if (response.status >= 500 || (response.status >= 300 && response.status < 400)) {
        return failure(503, 'Signing is temporarily unavailable. Please try again later.')
      }
      const output = new Headers(headers)
      for (const key of ['Content-Type', 'Content-Security-Policy', 'Cross-Origin-Opener-Policy', 'Retry-After']) {
        if (response.headers.has(key)) output.set(key, response.headers.get(key))
      }
      return new Response(response.body, { status: response.status, headers: output })
    } catch {
      return failure(503, 'Signing is temporarily unavailable. Please try again later.')
    }
  },
}
