import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { r2Identity, taskAccess } from '../../backend/tc/r2Access.mjs'

function session() {
  return {
    active: true, expires: Date.now() + 60000, zone: 'Asia/Kolkata',
    workspace: randomUUID(), member: randomUUID(), binding: randomUUID(), csrf: randomUUID(),
    permissions: ['tc:read', 'tc:write', 'unrelated'],
  }
}

test('only the exact server string true selects R2, with no shared fallback', async () => {
  const pool = {}
  const options = { pool, port: 5173, enabled: () => true, resolveSession: session }
  for (const r2 of [undefined, null, '', 'false', '1', 'TRUE', true, 'true ']) {
    const access = taskAccess({ ...options, r2 })
    assert.equal(access.r2, undefined)
    assert.equal(access.enabled(), true)
  }
  for (const missing of [{ pool: null }, { hostPool: pool }, { resolveSession: undefined }]) {
    const access = taskAccess({ ...options, r2: 'true', ...missing })
    assert.equal(access.enabled(), false)
    assert.equal(await access.resolveAccess({}), null)
  }
  const selected = taskAccess({ ...options, r2: 'true' })
  assert.equal(selected.enabled(), true)
  assert.equal(selected.r2, true)
  assert.equal(taskAccess({ ...options, r2: 'true', enabled: () => false }).enabled(), false)
})

test('shared development R2 is explicit and never overrides private authorization', async () => {
  const pool = {}
  const base = { pool, hostPool: {}, port: 3101, enabled: () => true, r2: 'true' }
  for (const sharedDevelopment of [undefined, false, 'true', 1]) {
    assert.equal(taskAccess({ ...base, sharedDevelopment }).enabled(), false)
  }
  const shared = { ...base, sharedDevelopment: true }
  assert.equal(taskAccess(shared).sharedR2, true)
  assert.equal(taskAccess({ ...shared, hostPool: pool }).enabled(), false)
  assert.equal(taskAccess({ ...shared, enabled: () => false }).enabled(), false)
  assert.equal(taskAccess({ ...shared, r2: 'false' }).r2, undefined)
  const denied = taskAccess({ ...shared, resolveSession: async () => null })
  assert.equal(denied.sharedR2, undefined)
  assert.equal(await denied.resolveAccess({}), null)
})

test('inactive, expired, invalid, or write-only host identities grant nothing', () => {
  const valid = session()
  assert.equal(r2Identity(null), null)
  for (const invalid of [
    { active: 1 }, { expires: Date.now() }, { expires: Infinity }, { expires: undefined },
    { permissions: ['tc:write'] }, { permissions: 'tc:read' }, { zone: 'Unknown/Invalid' },
    { workspace: '' }, { member: 'Name' }, { binding: null }, { csrf: 'x'.repeat(129) },
  ]) assert.equal(r2Identity({ ...valid, ...invalid }), null)
})

test('stable private references, separate session bindings and no board override', () => {
  const valid = session()
  const identity = r2Identity({ ...valid, board: randomUUID(), actor: randomUUID() })
  assert.deepEqual(identity.permissions, ['tc:read', 'tc:write'])
  assert.equal(identity.board, undefined)
  assert.notEqual(identity.workspace, valid.workspace)
  assert.notEqual(identity.member, valid.member)
  const renewal = r2Identity({ ...valid, binding: randomUUID(), csrf: randomUUID() })
  assert.equal(renewal.member, identity.member)
  assert.equal(renewal.workspace, identity.workspace)
  assert.notEqual(renewal.binding, identity.binding)
  for (const change of [{ member: randomUUID() }, { workspace: randomUUID() }]) {
    const moved = r2Identity({ ...valid, ...change })
    assert.notEqual(moved.member, identity.member)
    assert.notEqual(moved.binding, identity.binding)
  }
  const reader = r2Identity({ ...valid, permissions: ['tc:read'] })
  assert.notEqual(reader.binding, identity.binding)
  assert.deepEqual(reader.permissions, ['tc:read'])
})
