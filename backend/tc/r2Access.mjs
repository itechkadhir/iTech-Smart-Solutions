import { createHash } from 'node:crypto'
import { teamAccess } from './team.mjs'

const opaque = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(value)

function reference(kind, ...parts) {
  const hash = createHash('sha256').update(JSON.stringify([kind, ...parts])).digest('hex')
  return 'r2_' + hash
}

// A trusted server provider must verify the current session and workspace membership
// on every call. Never substitute browser fields, display labels or the shared team session.
export function r2Identity(session) {
  if (!session || session.active !== true || !Number.isSafeInteger(session.expires) ||
      session.expires <= Date.now() || !Array.isArray(session.permissions) ||
      !session.permissions.includes('tc:read')) return null
  const { member, workspace, binding, csrf, zone } = session
  if (![member, workspace, binding, csrf].every(opaque) ||
      typeof zone !== 'string' || !zone || zone.length > 128) return null
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
  } catch {
    return null
  }

  const permissions = ['tc:read']
  if (session.permissions.includes('tc:write')) permissions.push('tc:write')
  // The store defaults to a private member board without an explicit board grant.
  // Separate its keys from the legacy installation board and bind old tabs to one scope.
  return {
    active: true,
    workspace: reference('workspace', workspace),
    member: reference('member', workspace, member),
    binding: reference('session', binding, workspace, member, permissions, zone),
    csrf,
    permissions,
    zone,
  }
}

export function taskAccess({ pool, hostPool, port, enabled, r2, resolveSession, sharedDevelopment }) {
  const legacy = teamAccess({ pool, port, enabled })
  if (r2 !== 'true') return legacy

  const isolated = !!pool && pool !== hostPool
  // Explicit opt-in for the existing development team board only. A missing or
  // invalid employee session must never grant access to the shared board.
  if (sharedDevelopment === true && !resolveSession && isolated) {
    return { ...legacy, r2: true, sharedR2: true }
  }
  const ready = isolated && typeof resolveSession === 'function'
  return {
    pool,
    origin: legacy.origin,
    r2: true,
    enabled: () => ready && enabled() === true,
    resolveAccess: async (req) => ready ? r2Identity(await resolveSession(req)) : null,
  }
}
