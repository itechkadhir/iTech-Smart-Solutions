import { route } from './worker.local.js'

const origin = 'https://itech-smart-solutions-dev.nitheenkumar042.workers.dev'
const prefix = 'http://demo.itech.invalid:3101/_itech-demo/v1'

// Every API call, including PDFs and health, uses the demo namespace.
// The regular local listener rejects the demo Host even if the bridge is disabled.
function demoBinding(service) {
  return {
    async fetch(input, init) {
      const url = new URL(input)
      const reply = await service.fetch(prefix + url.pathname + url.search, init)
      if (reply.headers.get('X-iTech-Sandbox') !== 'synthetic-v1') {
        await reply.body?.cancel()
        throw Error('Demo unavailable')
      }
      return reply
    },
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.origin !== origin) return new Response(null, { status: 404 })
    const signing = /^\/sign(?:\/|$)/.test(url.pathname) || url.pathname.startsWith('/demo-sign/assets/')
    if (url.pathname.startsWith('/demo-sign/assets/')) {
      url.pathname = url.pathname.slice('/demo-sign'.length)
      request = new Request(url, request)
    }
    const demo = env.BACKEND && demoBinding(env.BACKEND)
    const reply = await route(request, { ASSETS: env.ASSETS, BACKEND: demo, SIGNING: demo }, signing, origin)
    const headers = new Headers(reply.headers)
    headers.set('X-Robots-Tag', 'noindex, nofollow')
    headers.set('X-iTech-Mode', 'public-demo')
    if (headers.has('Set-Cookie')) headers.append('Cache-Control', 'private')
    if (headers.get('Set-Cookie')?.startsWith('itech_tc=')) {
      headers.set('Set-Cookie', headers.get('Set-Cookie') + '; Secure')
    }
    const result = new Response(reply.body, { status: reply.status, headers })
    if (!headers.get('Content-Type')?.startsWith('text/html')) return result
    result.headers.set('Cache-Control', 'no-store')
    return new HTMLRewriter().on('html', {
      element(html) { html.setAttribute('data-itech-demo', 'true') },
    }).on('body', {
      element(body) {
        body.prepend('<aside style="background:#fff3cd;color:#362b00;text-align:center;font:600 13px/1.4 system-ui;padding:5px">Public demo · Shared sample data · Email is simulated · Use fictional details and test signatures only</aside>', { html: true })
      },
    }).transform(result)
  },
}
