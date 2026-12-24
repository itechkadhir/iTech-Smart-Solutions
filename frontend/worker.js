import access from './access.json' with { type: 'json' }

const headers = { 'Cache-Control': 'no-store' }
const cookieName = '__Host-itech'
const backend = 'http://127.0.0.1:3001'

function failure(status, error) {
  return Response.json({ error }, { status, headers })
}

async function validKey(key) {
  if (!/^[a-f0-9]{64}$/.test(key)) return false
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return hash === access.sha256
}

function sessionKey(request) {
  const cookie = request.headers.get('Cookie') || ''
  const prefix = cookieName + '='
  return cookie.split(';').map(item => item.trim())
    .find(item => item.startsWith(prefix))?.slice(prefix.length)
}

async function openSession(request) {
  const key = request.headers.get('X-iTech-Link')
  if (request.method !== 'POST' || !await validKey(key)) {
    return failure(401, 'This link is invalid or has been replaced.')
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...headers,
      'Set-Cookie': cookieName + '=' + key + '; Path=/; HttpOnly; Secure; SameSite=Strict',
    },
  })
}

async function health(env) {
  try {
    const result = await env.BACKEND.fetch(backend + '/api/health', {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    })
    if (result.ok && (await result.json())?.status === 'ok') {
      return Response.json({ connected: true }, { headers })
    }
  } catch {
    // Do not expose tunnel diagnostics to public callers.
  }
  return Response.json({ connected: false }, { status: 503, headers })
}

async function forward(request, url, env) {
  const contentType = request.headers.get('Content-Type')
  const outgoing = contentType ? { 'Content-Type': contentType } : {}
  const report = /^\/api\/tickets\/[^/]+\/report$/.test(url.pathname)
  const quotation = /^\/api\/quotations\/[1-9]\d{0,9}$/.test(url.pathname)
  if (quotation || report || /^\/api\/(customers|tickets)\/[^/]+$/.test(url.pathname)) {
    for (const name of ['X-Record-Version', 'X-Ticket-Generation']) {
      if (request.headers.has(name)) outgoing[name] = request.headers.get(name)
    }
  }
  if (/^\/api\/products\/(categories|types)\/[1-9]\d*$/.test(url.pathname) && request.headers.has('X-Record-Version')) {
    outgoing['X-Record-Version'] = request.headers.get('X-Record-Version')
  }
  const signing = url.pathname.startsWith('/api/signatures/')
  const stream = signing && ['/api/signatures/generate', '/api/signatures/agreement'].includes(url.pathname)
  if (signing) {
    if (!env.SIGNING_STAFF_KEY || request.headers.get('X-Signing-Intent') !== 'staff') {
      return failure(403, 'Signing is unavailable.')
    }
    outgoing['X-Signing-Key'] = env.SIGNING_STAFF_KEY
  }
  const isTeam = url.pathname.startsWith('/api/tc/')
  if (isTeam) {
    // The public Origin and private-link session have already been checked.
    if (request.headers.has('Origin')) outgoing.Origin = backend
    for (const name of ['X-TC-Binding', 'X-CSRF-Token', 'Sec-Fetch-Site']) {
      if (request.headers.has(name)) outgoing[name] = request.headers.get(name)
    }
    const session = request.headers.get('Cookie')?.split(/;\s*/)
      .find(value => /^itech_tc=[a-f0-9-]{36}$/.test(value))
    if (session) outgoing.Cookie = session
  }
  try {
    // Never forward the private access link or its session cookie.
    const response = await env.BACKEND.fetch(backend + url.pathname + url.search, {
      method: request.method,
      headers: outgoing,
      body: request.body,
      redirect: 'manual',
      signal: stream
        ? request.signal
        : AbortSignal.timeout(30000),
    })
    const requestId = response.headers.get('X-Request-ID')
    const version = (quotation || report || url.pathname === '/api/signatures/ack') && response.headers.get('X-Record-Version')
    const responseHeaders = { ...headers }
    if (signing) {
      for (const name of ['X-Mail-Attempt', 'Retry-After']) {
        if (response.headers.has(name)) responseHeaders[name] = response.headers.get(name)
      }
    }
    if (requestId) responseHeaders['X-Request-ID'] = requestId
    if (version) responseHeaders['X-Record-Version'] = version
    if (response.status === 204) return new Response(null, { status: 204, headers: responseHeaders })
    if (stream && response.ok &&
        response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
      return new Response(response.body, {
        headers: { ...headers, 'Content-Type': 'application/x-ndjson', 'Referrer-Policy': 'no-referrer' },
      })
    }
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      return failure(502, 'Unexpected response from the local API.')
    }
    const resultHeaders = { ...responseHeaders, 'Content-Type': 'application/json; charset=utf-8' }
    if (isTeam && response.ok && url.pathname === '/api/tc/availability') {
      const session = response.headers.get('Set-Cookie')?.split(';')[0]
      if (/^itech_tc=[a-f0-9-]{36}$/.test(session)) {
        resultHeaders['Set-Cookie'] = session + '; Path=/api/tc; HttpOnly; Secure; SameSite=Strict'
      }
    }
    return new Response(response.body, {
      status: response.status,
      headers: resultHeaders,
    })
  } catch {
    return failure(503, 'The local API is unavailable. Please try again.')
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }
    if (url.pathname === '/api/health' && request.method === 'GET') return health(env)

    const origin = request.headers.get('Origin')
    if ((origin || request.method !== 'GET') && origin !== url.origin) {
      return failure(403, 'Invalid request origin.')
    }
    if (url.pathname === '/api/session') return openSession(request)
    if (!await validKey(sessionKey(request))) {
      return failure(401, 'Open the current private iTech link to access this page.')
    }
    const teamRoute = /^\/api\/tc\/(availability|state|search|tasks\/[a-zA-Z0-9_-]{1,80})$/.test(url.pathname)
    const staffRoute = request.method === 'POST' &&
      /^\/api\/signatures\/(generate|agreement|agreement-email|agreement-device|ack|revoke|email)$/.test(url.pathname)
    const quotationRoute =
      (request.method === 'POST' && /^\/api\/quotations(?:\/search)?$/.test(url.pathname)) ||
      (['GET', 'PUT', 'DELETE'].includes(request.method) &&
        /^\/api\/quotations\/[1-9]\d{0,9}$/.test(url.pathname))
    const productRoute =
      (request.method === 'GET' && url.pathname === '/api/products') ||
      (request.method === 'POST' && /^\/api\/products\/(categories|types)$/.test(url.pathname)) ||
      (['PUT', 'DELETE'].includes(request.method) &&
        /^\/api\/products\/(categories|types)\/[1-9]\d*$/.test(url.pathname))
    const readiness = request.method === 'GET' && url.pathname === '/api/ready'
    if (!readiness && !staffRoute && !teamRoute && !productRoute && !quotationRoute &&
        !/^\/api\/(tickets|customers)(\/|$)/.test(url.pathname)) {
      return failure(404, 'Unknown API endpoint.')
    }
    return forward(request, url, env)
  },
}
