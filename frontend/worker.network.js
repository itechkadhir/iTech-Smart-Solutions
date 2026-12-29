import { route } from './worker.local.js'

const origin = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
const prefix = 'http://staff.itech.invalid:3101/_itech-staff/v1'

function unavailable(status) {
  return Response.json({
    error: status === 403 ? 'This network is not allowed.' : 'Local application unavailable.',
  }, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const client = request.headers.get('CF-Connecting-IP')
    if (url.origin !== origin || !request.cf || !client || request.headers.has('CF-Worker')) {
      return unavailable(403)
    }
    if (!env.BACKEND) return unavailable(503)

    // Use a new header set for each private request. Never pass through a
    // visitor-provided forwarding address, signing key or arbitrary upstream.
    let failure = 0
    const bridge = {
      async fetch(input, init = {}) {
        const target = new URL(input)
        const headers = new Headers(init.headers)
        headers.set('X-iTech-Edge-Address', client)
        const reply = await env.BACKEND.fetch(prefix + target.pathname + target.search, {
          ...init, headers, redirect: 'manual',
        })
        if (reply.headers.get('X-iTech-Bridge') !== 'staff-v1') {
          failure = reply.status === 403 ? 403 : 503
          await reply.body?.cancel()
          throw Error('Private origin rejected request')
        }
        return reply
      },
    }

    const path = url.pathname
    const signing = /^\/sign(?:\/|$)/.test(path) || path.startsWith('/network-sign/assets/')
    const api = /^\/api(?:\/|$)/.test(path)
    if (path.startsWith('/network-sign/assets/')) {
      url.pathname = path.slice('/network-sign'.length)
      request = new Request(url, request)
    }
    try {
      // API calls check the address during dispatch. Static assets and the
      // Worker-only health endpoint also require authorization before serving.
      if ((!api && !signing) || path === '/api/worker-health') {
        const access = await bridge.fetch('http://staff.itech.invalid/access')
        if (access.status !== 204) return unavailable(503)
      }
      const reply = await route(request, {
        ASSETS: env.ASSETS, BACKEND: bridge, SIGNING: bridge,
      }, signing, origin)
      if (failure) return unavailable(failure)
      const headers = new Headers(reply.headers)
      headers.set('Cache-Control', 'private, no-store')
      headers.set('X-Robots-Tag', 'noindex, nofollow')
      headers.set('X-iTech-Mode', 'local-network')
      headers.set('X-Frame-Options', 'DENY')
      if (headers.get('Set-Cookie')?.startsWith('itech_tc=')) {
        headers.set('Set-Cookie', headers.get('Set-Cookie') + '; Secure')
      }
      const result = new Response(reply.body, { status: reply.status, headers })
      if (!signing || !headers.get('Content-Type')?.startsWith('text/html')) return result
      const rewrite = name => ({
        element(tag) {
          const value = tag.getAttribute(name)
          if (value?.startsWith('/assets/')) tag.setAttribute(name, '/network-sign' + value)
        },
      })
      return new HTMLRewriter().on('script[src]', rewrite('src')).on('link[href]', rewrite('href')).transform(result)
    } catch {
      return unavailable(failure || 503)
    }
  },
}
