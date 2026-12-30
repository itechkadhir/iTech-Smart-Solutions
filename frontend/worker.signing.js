import { route } from './worker.local.js'

const origin = 'https://itech-sign-dev.nitheenkumar042.workers.dev'
const terms = new Set(['?terms=service', '?terms=warranty', '?terms=amc'])

// This Worker has only the customer listener binding. Staff requests go to
// the separate staff Worker, which applies the local network policy.
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const headers = {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
    }
    if (url.origin !== origin || request.headers.has('CF-Worker') ||
        (url.search && !(request.method === 'GET' && /^\/sign\/?$/.test(url.pathname) && terms.has(url.search)))) {
      return new Response(null, { status: 404, headers })
    }
    const reply = await route(request, { SIGNING: env.SIGNING }, true, origin)
    const outgoing = new Headers(reply.headers)
    for (const [key, value] of Object.entries(headers)) outgoing.set(key, value)
    return new Response(reply.body, { status: reply.status, headers: outgoing })
  },
}
