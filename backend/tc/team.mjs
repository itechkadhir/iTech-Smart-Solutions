import { randomUUID } from 'node:crypto'

// Each iTech installation has one team board in its own database.
const workspace = 'e566cce7-4a2b-4870-8b9a-53b9df94976d'
const board = 'f319ae37-bcbd-45ee-b1f0-97c6878cc250'
const lifetime = 24 * 60 * 60 * 1000
const cookie = 'itech_tc'

export function isTeamBoard(identity) {
  return identity.workspace === workspace && identity.board === board
}

export function teamAccess({ pool, port, enabled, zone = 'Asia/Kolkata' }) {
  const sessions = new Map()
  const origin = new Set()
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    for (const number of [port, 5173]) origin.add('http://' + host + ':' + number)
  }

  function resolveAccess(req) {
    const now = Date.now()
    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find((item) => item.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const session = sessions.get(token)
    if (session && session.expires > now) {
      session.expires = now + lifetime
      sessions.delete(token)
      sessions.set(token, session)
      return session
    }
    if (req.method !== 'GET' || req.path !== '/availability') return null

    // The host admits local users or checks the private link at its proxy.
    // This session identifies the actor for personal stars and CSRF checks.
    // Renewals move to the end, so only the expired prefix needs inspection.
    for (const [id, entry] of sessions) {
      if (entry.expires > now) break
      sessions.delete(id)
    }
    if (sessions.size >= 4096) return null
    const id = randomUUID()
    const access = {
      workspace,
      board,
      member: randomUUID(),
      binding: randomUUID(),
      csrf: randomUUID(),
      active: true,
      permissions: ['tc:read', 'tc:write'],
      zone,
      expires: now + lifetime,
    }
    sessions.set(id, access)
    req.res.cookie(cookie, id, { path: '/api/tc', httpOnly: true, sameSite: 'strict' })
    return access
  }

  return { pool, enabled, origin, resolveAccess }
}
