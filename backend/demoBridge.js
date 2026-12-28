import express from 'express'
import { request } from 'node:http'

const prefix = '/_itech-demo/v1/'

// The VPC service has a fixed destination port. Dispatch before any real JSON,
// database, mail or signing middleware. Never fall through from the demo host.
export function withDemo(localApp) {
  const gateway = express()
  gateway.disable('x-powered-by')
  gateway.use((req, res) => {
    const demoHost = req.hostname === 'demo.itech.invalid'
    if (!demoHost && !req.url.startsWith('/_itech-demo')) return localApp(req, res)
    if (!demoHost || !req.url.startsWith(prefix)) return res.sendStatus(404)
    const headers = { host: 'demo.itech.invalid' }
    if (req.method !== 'GET') headers['transfer-encoding'] = 'chunked'
    for (const name of ['content-type', 'origin', 'sec-fetch-site', 'cookie',
      'x-signing-intent', 'x-record-version', 'x-tc-binding', 'x-csrf-token']) {
      if (req.headers[name]) headers[name] = req.headers[name]
    }
    const fail = () => {
      if (res.headersSent) res.destroy()
      else res.status(503).end()
    }
    const upstream = request({
      hostname: '127.0.0.1', port: 3125, method: req.method, path: req.url, headers,
    }, reply => {
      if (reply.headers['x-itech-sandbox'] !== 'synthetic-v1') {
        reply.destroy()
        return fail()
      }
      const output = { ...reply.headers }
      for (const key of ['connection', 'keep-alive', 'transfer-encoding']) delete output[key]
      res.writeHead(reply.statusCode, output)
      reply.on('error', fail).pipe(res)
    })
    upstream.on('error', fail)
    upstream.setTimeout(90000, () => upstream.destroy())
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  return gateway
}
