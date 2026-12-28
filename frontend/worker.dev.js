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

    return json({ error: 'API connection pending setup.' }, 503)
  }
}
