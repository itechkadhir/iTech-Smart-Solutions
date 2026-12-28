import { once } from 'node:events'
import { createServer } from 'node:http'
import { pipeline } from 'node:stream/promises'
import worker, { signingWorker } from '../../frontend/worker.local.js'

// Only bind to an ephemeral, isolated stage app. Never resolve targets from
// environment variables, the request Host, or the deployed VPC configuration.
export async function serveWorker(app, origin, signing) {
  const inner = app.listen(0, '127.0.0.1')
  await once(inner, 'listening')
  const address = 'http://127.0.0.1:' + inner.address().port
  const binding = {
    fetch(input, options) {
      const url = new URL(input.url ?? input)
      const headers = new Headers(options?.headers ?? input.headers)
      headers.set('accept-encoding', 'identity')
      headers.delete('host')
      return fetch(address + url.pathname + url.search, {
        ...options, headers, redirect: 'manual', duplex: 'half',
        signal: options?.signal ?? input.signal,
      })
    },
  }
  const entry = signing ? signingWorker : worker
  const assets = {
    fetch(request) {
      // Express matches paths case-insensitively. Asset fallback must never hit its API.
      if (!['GET', 'HEAD'].includes(request.method) || /^\/api(?:\/|$)/i.test(new URL(request.url).pathname)) {
        return new Response(null, { status: 404 })
      }
      return binding.fetch(request, { method: request.method })
    },
  }
  const env = signing ? { SIGNING: binding } : { BACKEND: binding, ASSETS: assets }
  const outer = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host || !req.url.startsWith('/')) {
      res.writeHead(403).end()
      return
    }
    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableFinished) controller.abort()
    })
    try {
      const request = new Request(origin + req.url, {
        method: req.method, headers: req.headers, signal: controller.signal,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : req, duplex: 'half',
      })
      const reply = await entry.fetch(request, env)
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      if (reply.body) await pipeline(reply.body, res)
      else res.end()
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Local Worker adapter:', error.name)
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end()
    }
  })
  const close = () => {
    for (const server of [outer, inner]) {
      server.close()
      server.closeAllConnections()
    }
  }
  try {
    outer.listen(Number(new URL(origin).port), '127.0.0.1')
    await once(outer, 'listening')
    return { origin, close }
  } catch (error) {
    close()
    throw error
  }
}
