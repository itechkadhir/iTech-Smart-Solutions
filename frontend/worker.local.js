// The local entry is loopback only. The demo entry supplies an isolated binding.
import publicWorker from './worker.dev.js'

// Match the encoded pathname so the slash in a ticket number stays in one segment.
const routes = [
  ['GET POST', /^\/api\/products$/],
  ['POST', /^\/api\/services(?:\/(?:import|search))?$/],
  ['PUT DELETE', /^\/api\/services\/\d+$/],
  ['POST', /^\/api\/(?:products|customers)\/(?:import|search)$/],
  ['GET', /^\/api\/(?:customers|ticket-number)$/],
  ['PUT DELETE', /^\/api\/(?:products|customers)\/[^/]+$/],
  ['GET POST PATCH', /^\/api\/customers\/[^/]+\/history$/],
  ['GET', /^\/api\/(?:customers\/\d+|tickets\/[^/]+)\/delete-impact$/],
  ['GET POST', /^\/api\/tickets$/],
  ['POST', /^\/api\/tickets\/(?:search|page|history)$/],
  ['GET PUT PATCH DELETE', /^\/api\/tickets\/[^/]+$/],
  ['PUT', /^\/api\/tickets\/[^/]+\/engineer-signature$/],
  ['POST', /^\/api\/quotations(?:\/(?:tickets|pdf|history|response|revisions))?$/],
  ['DELETE', /^\/api\/quotations\/[^/]+$/],
  ['POST', /^\/api\/amc-(?:registrations|references|lookup|history)$/],
  ['GET PUT DELETE', /^\/api\/tickets\/[^/]+\/amc$/],
  ['GET PUT PATCH', /^\/api\/tickets\/[^/]+\/report$/],
  ['GET PUT', /^\/api\/tickets\/[^/]+\/(?:receipt|challan)$/],
  ['GET', /^\/api\/tickets\/[^/]+\/(?:amc|receipt|challan)\/pdf$/],
  ['GET', /^\/api\/tc\/(?:availability|today|search|tasks\/[^/]+)$/],
  ['GET POST', /^\/api\/tc\/state$/],
  ['POST', /^\/api\/(?:quotations\/[^/]+|tickets\/[^/]+\/report)\/email(?:\/preview)?$/],
  ['POST', /^\/api\/tickets\/[^/]+\/receipt\/(?:email|warranty)$/],
  ['POST', /^\/api\/signatures\/(?:agreement|agreement-device|agreement-email|ticket-approval|report-link|generate|email|ack|revoke)$/],
]

const customerRoutes = [
  ['GET', /^\/sign\/?$/],
  ['GET', /^\/sign\/warranty-terms\.pdf$/],
  ['GET', /^\/assets\/[\w.-]+$/],
  ['POST', /^\/sign\/(?:review|correct|sign|warranty\/(?:review|sign))$/],
]

const failure = (status, error) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

function copyHeaders(source, names) {
  const result = new Headers()
  for (const name of names) {
    if (source.has(name)) result.set(name, source.get(name))
  }
  return result
}

async function forward(request, url, binding, customer) {
  if (!binding) return failure(503, 'Local service unavailable.')
  const team = url.pathname.startsWith('/api/tc/')
  const headers = copyHeaders(request.headers, ['Content-Type', 'Origin', 'Sec-Fetch-Site'])
  if (!customer) {
    for (const name of ['X-Record-Version', 'X-Signing-Intent', 'X-TC-Binding', 'X-CSRF-Token']) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name))
    }
  }
  if (team) {
    const session = request.headers.get('Cookie')?.split(/;\s*/).find(c => c.startsWith('itech_tc='))
    if (session) headers.set('Cookie', session)
  }
  try {
    const target = customer ? 'http://127.0.0.1:3112' : 'http://127.0.0.1:3101'
    const reply = await binding.fetch(target + url.pathname + url.search, {
      method: request.method, headers, body: request.body,
      signal: request.signal, redirect: 'manual',
    })
    if (reply.status >= 300 && reply.status < 400) {
      await reply.body?.cancel()
      return failure(502, 'Unexpected service redirect.')
    }
    const outgoing = copyHeaders(reply.headers, [
      'Content-Type', 'Content-Disposition', 'X-Preview-Id', 'X-Attachment-Name',
      'X-Last-Sent', 'Retry-After', 'Content-Security-Policy', 'X-Frame-Options',
      'Cross-Origin-Opener-Policy',
    ])
    outgoing.set('X-Content-Type-Options', 'nosniff')
    outgoing.set('Referrer-Policy', 'no-referrer')
    outgoing.set('Cache-Control', 'no-store')
    const cookie = reply.headers.get('Set-Cookie')
    if (team && cookie?.startsWith('itech_tc=')) outgoing.set('Set-Cookie', cookie)
    // Preserve binary PDFs, empty 204 responses and live acknowledgement events.
    return new Response(reply.body, { headers: outgoing, status: reply.status })
  } catch {
    return failure(503, 'Local service unavailable.')
  }
}

export function route(request, env, customer, allowedOrigin) {
  const url = new URL(request.url)
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (allowedOrigin ? url.origin !== allowedOrigin : !local) {
    return failure(403, 'Local preview only.')
  }
  const path = url.pathname
  if (!customer && !/^\/(?:api|sign)(?:\/|$)/.test(path)) return env.ASSETS.fetch(request)
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if ((origin !== null && origin !== url.origin) ||
      (site && site !== 'same-origin' && !(request.method === 'GET' && (customer || site === 'none')))) {
    return failure(403, 'Invalid request origin.')
  }
  if (!customer && /^\/api\/(?:worker-health|health|(?:amc|warranty|product-receipt)-terms|challan-terms\/(?:new|service))$/.test(path)) {
    return publicWorker.fetch(request, env)
  }
  const allowed = customer ? customerRoutes : routes
  if (!allowed.some(([methods, pattern]) => pattern.test(path) && methods.split(' ').includes(request.method))) {
    return failure(404, 'Route unavailable.')
  }
  if (request.method !== 'GET' && !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
    return failure(403, 'JSON required.')
  }
  return forward(request, url, customer ? env.SIGNING : env.BACKEND, customer)
}

export default { fetch: (request, env) => route(request, env, false) }
export const signingWorker = { fetch: (request, env) => route(request, env, true) }
