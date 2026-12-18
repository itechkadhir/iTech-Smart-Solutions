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
  try {
    // The session cookie and link never go to Express. Forward only JSON to the fixed VPC service.
    const response = await env.BACKEND.fetch(backend + url.pathname + url.search, {
      method: request.method,
      headers: contentType ? { 'Content-Type': contentType } : {},
      body: request.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    })
    if (response.status === 204) return new Response(null, { status: 204, headers })
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      return failure(502, 'Unexpected response from the local API.')
    }
    return new Response(response.body, {
      status: response.status,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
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
    if (!/^\/api\/(tickets|customers)(\/|$)/.test(url.pathname)) {
      return failure(404, 'Unknown API endpoint.')
    }
    return forward(request, url, env)
  },
}
