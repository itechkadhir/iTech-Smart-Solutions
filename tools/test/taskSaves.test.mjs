import assert from 'node:assert/strict'
import { test } from 'node:test'
import { taskSaves } from '../../frontend/src/tc/taskSaves.mjs'
import { emptyState, reduce } from '../../shared/tc/model.mjs'

const list = { type: 'new-list', id: 'one', name: 'Workshop' }
const create = {
  type: 'add-task', id: 'visit', listId: list.id, parentId: null, title: ' Visit ',
  notes: '', scope: 'work', priority: 'normal', repeat: 'none', due: null,
  schedule: { date: '2026-12-31', start: 570, duration: 45 },
}
const star = { type: 'set-star', id: create.id, star: true }
const done = { type: 'set-complete', id: create.id, done: true }
const lists = reduce(emptyState(), list)
const original = reduce(lists, create)
const reject = code => Object.assign(new Error('Operation failed'), { code })

function fixture(initial, adapter) {
  const result = { board: initial, updates: [] }
  result.saves = taskSaves(adapter, () => result.board, (board, action, error) => {
    result.board = board
    result.updates.push({ action, error })
  })
  return result
}

test('rapid toggles keep their order and only the final confirmation releases navigation', async () => {
  let stored = original
  const revisions = []
  const step = Promise.withResolvers()
  const { saves, updates } = fixture(stored, {
    async mutate({ expectedRevision, action }) {
      revisions.push(expectedRevision)
      if (action === done) await step.promise
      return stored = reduce(stored, action)
    },
  })
  const first = saves.enqueue(star)
  const second = saves.enqueue(done)
  const visits = []
  saves.afterSave(() => visits.push('Calendar'))
  await first
  assert.equal(updates.length, 0)
  assert.equal(saves.pending, true)
  assert.equal(saves.latest('set-star', create.id).star, true)
  const third = saves.enqueue({ ...star, star: false })
  assert.deepEqual(visits, [])
  step.resolve()
  assert.deepEqual(await Promise.all([second, third]), ['', ''])
  assert.equal(updates.length, 1)
  assert.deepEqual(visits, ['Calendar'])
  assert.deepEqual(revisions, [2, 3, 4])
  assert.deepEqual(stored.stars, [])
  assert.ok(stored.tasks[0].completedAt)
  assert.equal(saves.pending, false)
})

test('repeated arrow keys advance twice even while the first reorder is pending', async () => {
  for (const type of ['reorder-list', 'move-task']) {
    let board = original
    for (const id of ['two', 'three']) board = reduce(board, type === 'reorder-list'
      ? { ...list, name: id, id } : { ...create, title: id, id })
    const field = type === 'reorder-list' ? 'lists' : 'tasks'
    const initial = board[field]
    const id = initial[0].id
    const { saves } = fixture(board, { async mutate({ action }) { return board = reduce(board, action) } })
    const move = () => saves.enqueue({
      type, id, target: saves.adjacent(initial, type, id, false), before: false, listId: list.id,
    })
    const pending = [move(), move()]
    assert.equal(saves.adjacent(initial, type, id, false), undefined)
    assert.equal(saves.adjacent(initial, type, id, true), 'three')
    assert.deepEqual(await Promise.all(pending), ['', ''])
    assert.deepEqual(board[field].map(row => row.id), ['two', 'three', id])
    assert.equal(initial[0].id, id)
  }
})

test('a rejected action reports subsequent cancellations and preserves earlier confirmations', async () => {
  const calls = []
  const result = fixture(original, { async mutate({ action }) {
    calls.push(action)
    if (action === done) throw reject('request')
    return reduce(original, action)
  } })
  const { saves } = result
  const pending = [star, done, { ...star, star: false }].map(action => saves.enqueue(action))
  let navigated = false
  saves.afterSave(() => { navigated = true })
  const [first, second, third] = await Promise.all(pending)
  assert.equal(first, '')
  assert.match(second, /cancelled/i)
  assert.equal(second, third)
  assert.deepEqual(calls, [star, done])
  assert.equal(navigated, false)
  assert.equal(result.board.tasks[0].completedAt, null)
  assert.deepEqual(result.board.stars, [create.id])
})

test('a failed write and failed read keep a stable create ID for a later retry', async () => {
  let attempts = 0
  const result = fixture(lists, {
    async mutate() { throw reject(++attempts === 1 ? 'transient' : 'conflict') },
    async getState() {
      if (attempts === 1) throw reject('transient')
      return original
    },
  })
  assert.match(await result.saves.enqueue(create), /could not confirm/i)
  assert.equal(attempts, 1)
  assert.equal(await result.saves.enqueue(create), '')
  assert.equal(result.board.tasks.length, 1)
  assert.equal(result.board.tasks[0].title, 'Visit')
  assert.equal(attempts, 2)
})

test('an incomplete response needs matching readback, including task and list identity', async () => {
  for (const [before, action, after] of [
    [emptyState(), list, lists],
    [lists, create, original],
    [original, star, reduce(original, star)],
    [original, done, reduce(original, done)],
    [original, { ...create, type: 'edit-task', title: 'Changed' },
      reduce(original, { ...create, type: 'edit-task', title: 'Changed' })],
  ]) {
    const result = fixture(before, { async mutate() { return {} }, async getState() { return after } })
    assert.equal(await result.saves.enqueue(action), '')
    assert.equal(result.board, after)
  }
  const wrong = reduce(lists, { ...create, notes: 'Different draft' })
  const result = fixture(lists, { async mutate() { return null }, async getState() { return wrong } })
  assert.match(await result.saves.enqueue(create), /board changed/i)
})

test('an explicit stale revision is never silently replayed, even if a star already matches', async () => {
  let calls = 0
  const result = fixture(original, {
    async mutate() { calls++; throw reject('conflict') },
    async getState() { return reduce(original, star) },
  })
  assert.match(await result.saves.enqueue(star), /board changed/i)
  assert.equal(calls, 1)
  assert.deepEqual(result.board.stars, [create.id])
})

test('an older form cannot undo a queued Calendar change', async () => {
  const move = { type: 'schedule', id: create.id, schedule: { ...create.schedule, start: 600 } }
  let calls = 0
  const result = fixture(original, { async mutate({ action }) {
    calls++
    return reduce(original, action)
  } })
  const first = result.saves.enqueue(move)
  const second = result.saves.enqueue({ ...create, type: 'edit-task', notes: 'Old time' }, original.tasks[0])
  assert.equal(await first, '')
  assert.match(await second, /changed elsewhere/)
  assert.equal(calls, 1)
  assert.deepEqual(result.board.tasks[0].schedule, move.schedule)
})

test('closing the board stops queued writes and a late response cannot reopen it', async () => {
  const pending = Promise.withResolvers()
  let calls = 0
  const { saves, updates } = fixture(original, { mutate() { calls++; return pending.promise } })
  const first = saves.enqueue(star)
  const second = saves.enqueue(done)
  saves.clear()
  pending.resolve(reduce(original, star))
  assert.deepEqual(await Promise.all([first, second]), ['Board closed.', 'Board closed.'])
  assert.equal(calls, 1)
  assert.deepEqual(updates, [])
})
