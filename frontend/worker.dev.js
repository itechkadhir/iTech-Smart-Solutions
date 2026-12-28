const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)

    if (pathname !== '/api' && !pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    if (request.method === 'GET' && pathname === '/api/worker-health') {
      return json({
        worker: 'ok',
        backendConfigured: Boolean(env.BACKEND)
      })
    }

    if (request.method === 'GET' && pathname === '/api/health' && env.BACKEND) {
      try {
        const reply = await env.BACKEND.fetch(
          'http://127.0.0.1:3101/api/health',
          { redirect: 'manual' }
        )

        if (reply.ok && (await reply.json()).status === 'ok') {
          return json({ status: 'ok' })
        }
      } catch {
        return json({ status: 'unavailable' }, 503)
      }

      return json({ status: 'unavailable' }, 503)
    }

    const terms = [
      '/api/amc-terms',
      '/api/warranty-terms',
      '/api/product-receipt-terms',
      '/api/challan-terms/new',
      '/api/challan-terms/service'
    ]

    if (request.method === 'GET' && terms.includes(pathname) && env.BACKEND) {
      const original = pathname === '/api/amc-terms' &&
        new URL(request.url).searchParams.get('original') === '1'

      const target = 'http://127.0.0.1:3101' + pathname +
        (original ? '?original=1' : '')

      try {
        const pdf = await env.BACKEND.fetch(target, {
          redirect: 'manual'
        })

        if (pdf.ok && pdf.headers.get('content-type')?.startsWith('application/pdf')) {
          return new Response(pdf.body, {
            headers: {
              'Content-Type': 'application/pdf',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store'
            }
          })
        }
      } catch {
        return json({ error: 'Backend unavailable.' }, 503)
      }

      return json({ error: 'Terms PDF unavailable.' }, 502)
    }

    return json({ error: 'API connection pending setup.' }, 503)
  }
}

