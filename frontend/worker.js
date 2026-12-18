const headers = { 'Cache-Control': 'no-store' }

function healthResponse(connected) {
  return Response.json({ connected }, { status: connected ? 200 : 503, headers })
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname !== '/api' && !pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    // Keep customer and ticket routes private until access controls are in place.
    if (pathname !== '/api/health') {
      return Response.json({ error: 'Access restricted.' }, { status: 403, headers })
    }
    if (request.method !== 'GET') {
      return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } })
    }

    try {
      const response = await env.BACKEND.fetch('http://127.0.0.1:3001/api/health', {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      return healthResponse(response.ok && (await response.json())?.status === 'ok')
    } catch {
      return healthResponse(false)
    }
  },
}
