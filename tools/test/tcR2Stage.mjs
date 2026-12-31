import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, migrateR2 } from '../../backend/tc/migration.mjs'
import { grantTeamTables, stage } from './stage.mjs'

// Only after the temporary schema and directory checks in migrateR2 have succeeded.
export async function prepareR2Storage(admin, hostPool, featurePool) {
  await migrateR2(admin, { enabled: true })
  const denied = { code: 'ER_TABLEACCESS_DENIED_ERROR' }
  for (const table of ['tc_reminder', 'tc_hold']) {
    for (const pool of [hostPool, featurePool])
      await assert.rejects(pool.query('SELECT * FROM ??', [table]), denied)
    await admin.query("GRANT SELECT,INSERT,UPDATE,DELETE ON synthetic.?? TO 'test_tc'@'127.0.0.1'", [table])
    await assert.rejects(hostPool.query('SELECT * FROM ??', [table]), denied)
  }
  await assert.rejects(featurePool.query('SELECT * FROM customers'), denied)
  await assert.rejects(featurePool.query('DELETE FROM tc_schema WHERE version=2'), denied)
}

export async function request(origin, path, { cookie, policy, body, status = 200, headers } = {}) {
  const response = await fetch(origin + '/api/tc/' + path, {
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    headers: {
      Origin: origin, 'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(policy ? { 'X-TC-Binding': policy.binding, 'X-CSRF-Token': policy.csrf } : {}),
      ...headers,
    },
    body: body && JSON.stringify(body),
  })
  assert.equal(response.status, status, path + ' returned ' + response.status)
  const result = await response.json()
  return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}

export async function client(origin, cookie) {
  const { result: policy, cookie: issued } = await request(origin, 'availability', { cookie })
  if (policy.r2) {
    assert.equal(issued, undefined)
    assert.deepEqual(Object.keys(policy).sort(), ['binding', 'canWrite', 'csrf', 'enabled', 'r2', 'zone'])
  }
  const auth = { cookie: issued ?? cookie, policy }
  const send = async (path, options) => (await request(origin, path, { ...auth, ...options })).result
  return {
    ...auth, send, read: () => send('state'),
    save: (revision, action, status = 200, headers) =>
      send('state', { body: { expectedRevision: revision, action }, status, headers }),
  }
}

// Only the disposable test host gets this registry. The browser receives a random
// session key, never a member, workspace, permission or board selector.
export async function stageR2(run) {
  await stage(async ({ host, admin, hostPool, featurePool, serve }) => {
    await migrate(admin, { enabled: true }) // Existing R1 schema, synthetic database only.
    await grantTeamTables(admin)
    const sessions = new Map()
    const members = [randomUUID(), randomUUID()]
    const workspaces = [randomUUID(), randomUUID()]

    function signIn(user, space, permissions = ['tc:read', 'tc:write']) {
      const key = randomUUID()
      const session = {
        member: members[user], workspace: workspaces[space], active: true,
        expires: Date.now() + 600000, binding: randomUUID(), csrf: randomUUID(),
        permissions, zone: 'Asia/Kolkata',
      }
      sessions.set(key, session)
      return { cookie: 'test_session=' + key, session }
    }

    function resolveSession(req) {
      const key = req.headers.cookie?.match(/(?:^|;\s*)test_session=([a-f0-9-]+)(?:;|$)/)?.[1]
      return sessions.get(key)
    }

    async function start(options = {}) {
      const { origin } = await serve(url => host.team(hostPool, {
        port: new URL(url).port, pool: featurePool, r2: 'true', resolveSession, ...options,
      }), { worker: false })
      return origin
    }

    await run({ admin, signIn, start, resolveSession, hostPool, featurePool })
  })
}
