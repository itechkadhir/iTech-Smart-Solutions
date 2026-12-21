import assert from 'node:assert/strict'
import test from 'node:test'
import { board } from '../../backend/tc/store.mjs'
import { teamAccess } from '../../backend/tc/team.mjs'

// Pause after the first transaction has selected its revision, before task rows arrive.
function fixture() {
  const pendingReads = new Map()
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  const counts = { loads: 0, commits: 0, rollbacks: 0, releases: 0 }
  function read({
    workspace = 'workspace',
    boardId = 'board',
    member = 'one',
    revision = 7,
    recheck = async () => {},
    includeStars = true,
  } = {}) {
    const identity = { workspace, board: boardId, member }
    const pool = {
      async getConnection() {
        return {
          async query() {},
          async beginTransaction() {},
          async execute(sql, params) {
            assert.deepEqual(params.slice(0, 2), [workspace, boardId])
            if (sql.includes('FROM tc_revisions')) return [[{ revision }]]
            if (sql.includes('FROM tc_lists')) return [[{ id: 'list', name: boardId }]]
            if (sql.includes('FROM tc_stars')) {
              assert.equal(params[2], member)
              return [[{ task_id: member }]]
            }
            assert.match(sql, /FROM tc_tasks/)
            if (++counts.loads === 1) {
              started.resolve()
              await release.promise
            }
            return [
              ['one', 'two'].map((id) => ({
                id,
                listId: 'list',
                details: { title: [workspace, boardId, revision].join('/') },
              })),
            ]
          },
          async commit() {
            counts.commits++
          },
          async rollback() {
            counts.rollbacks++
          },
          release() {
            counts.releases++
          },
        }
      },
    }
    return board(pool, identity, null, recheck, { pendingReads, includeStars })
  }
  return { started: started.promise, release, counts, read, pendingReads }
}

test('only overlapping reads share work, with separate actor stars and permission checks', async () => {
  const f = fixture()
  const first = f.read()
  await f.started
  const second = f.read({ member: 'two' })
  const search = f.read({ includeStars: false })
  const denied = assert.rejects(
    f.read({
      recheck: async () => {
        throw Object.assign(new Error('revoked'), { tcStatus: 403 })
      },
    }),
    { tcStatus: 403 },
  )
  await new Promise((resolve) => setImmediate(resolve))
  f.release.resolve()
  assert.deepEqual((await first).stars, ['one'])
  assert.deepEqual((await second).stars, ['two'])
  assert.deepEqual((await search).stars, [])
  await denied
  assert.deepEqual(f.counts, { loads: 1, commits: 3, rollbacks: 1, releases: 4 })
  assert.equal(f.pendingReads.size, 0)
  await f.read()
  assert.equal(f.counts.loads, 2)
})

test('other workspaces, boards and newer revisions make independent reads', async () => {
  const f = fixture()
  const first = f.read()
  await f.started
  const others = await Promise.all([
    f.read({ workspace: 'other' }),
    f.read({ boardId: 'private' }),
    f.read({ revision: 8 }),
  ])
  f.release.resolve()
  assert.equal((await first).tasks[0].title, 'workspace/board/7')
  assert.deepEqual(
    others.map((s) => s.tasks[0].title),
    ['other/board/7', 'workspace/private/7', 'workspace/board/8'],
  )
  assert.equal(f.counts.loads, 4)
  assert.equal(f.pendingReads.size, 0)
})

test('a failed read rolls back every waiting transaction and permits a fresh retry', async () => {
  const f = fixture()
  const first = f.read()
  await f.started
  const results = Promise.allSettled([first, f.read({ member: 'two' })])
  await new Promise((resolve) => setImmediate(resolve))
  f.release.reject(new Error('synthetic read failure'))
  assert.ok((await results).every((r) => r.reason?.message === 'synthetic read failure'))
  assert.equal(f.pendingReads.size, 0)
  assert.deepEqual(f.counts, { loads: 1, commits: 0, rollbacks: 2, releases: 2 })
  assert.equal((await f.read()).revision, 7)
})

test('a fresh process cannot accept another process session and expired sessions fail closed', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const start = () => teamAccess({ port: 5173, enabled: () => true }).resolveAccess
  const resolve = start()
  const headers = {}
  const req = {
    method: 'GET',
    path: '/availability',
    headers,
    res: {
      cookie(name, value) {
        headers.cookie = name + '=' + value
      },
    },
  }
  const actor = resolve(req).member
  req.path = '/state'
  assert.equal(resolve(req).member, actor)
  assert.equal(start()(req), null)
  t.mock.timers.tick(24 * 60 * 60 * 1000)
  assert.equal(resolve(req), null)
})
