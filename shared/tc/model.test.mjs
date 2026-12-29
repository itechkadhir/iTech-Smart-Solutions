import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyState,
  reduce,
  openStars,
  tasksIn,
  search,
  isTaskDate,
  shiftDate,
  weekSegments,
} from './model.mjs'
function createMemoryAdapter(seed = emptyState()) {
  let data = structuredClone(seed)
  return {
    async getState() {
      return structuredClone(data)
    },
    async mutate({ expectedRevision, action }) {
      if (data.revision !== expectedRevision) {
        const e = new Error('This view was updated by another change.')
        e.code = 'conflict'
        throw e
      }
      data = reduce(data, action)
      return structuredClone(data)
    },
  }
}

const now = '2026-01-01T00:00:00.000Z'
let s = emptyState()
function r(x, a) {
  return reduce(x, a, now)
}
s = r(s, { type: 'new-list', id: 'l1', name: 'Planner' })
s = r(s, { type: 'new-list', id: 'l2', name: 'I1' })
const task = {
  type: 'add-task',
  id: 't',
  listId: 'l1',
  title: 'Synthetic report',
  notes: 'some orange detail',
  scope: 'work',
  priority: 'normal',
  due: null,
  repeat: 'none',
  schedule: { date: '2026-01-01', start: 1410, duration: 60 },
}
s = r(s, task)
test('S is a projection; completion and unstar never relocate', () => {
  let x = r(s, { type: 'set-star', id: 't', star: true })
  assert.deepEqual(
    openStars(x).map((t) => t.id),
    ['t'],
  )
  x = r(x, { type: 'set-complete', id: 't', done: true })
  assert.equal(openStars(x).length, 0)
  assert.equal(tasksIn(x, 'l1')[0].completedAt, now)
  x = r(x, { type: 'set-star', id: 't', star: false })
  assert.equal(tasksIn(x, 'l1').length, 1)
  assert.equal(search(x, 'report orange')[0].id, 't')
})
test('manual list reorder and parent-child move', () => {
  let x = r(s, { type: 'reorder-list', id: 'l1', target: 'l2', before: false })
  assert.deepEqual(
    x.lists.map((l) => l.id),
    ['l2', 'l1'],
  )
  x = r(x, { ...task, id: 'a', parentId: 't', schedule: null })
  assert.throws(() => r(x, { type: 'move-task', id: 'a', listId: 'l2' }))
  x = r(x, { type: 'move-task', id: 't', listId: 'l2', scope: 'personal' })
  assert.deepEqual(
    x.tasks.map((t) => [t.listId, t.scope]),
    [
      ['l2', 'personal'],
      ['l2', 'personal'],
    ],
  )
  x = r(x, { type: 'remove-task', id: 't' })
  assert.equal(tasksIn(x, 'l2').length, 0)
  assert.equal(search(x, 'report').length, 0)
})
test('drag retains duration; crossing midnight does not create a task; all-day and due are distinct', () => {
  let x = r(s, {
    type: 'schedule',
    id: 't',
    schedule: { date: '2026-01-02', start: 1420, duration: 60 },
  })
  const e = weekSegments(x, '2026-01-02', 3)
  assert.equal(x.tasks.length, 1)
  assert.deepEqual(
    e.map((p) => [p.task.id, p.date, p.start, p.end]),
    [
      ['t', '2026-01-02', 1420, 1440],
      ['t', '2026-01-03', 0, 40],
    ],
  )
  x = r(x, {
    type: 'schedule',
    id: 't',
    schedule: { date: '2026-01-04', start: null, duration: null },
  })
  assert.equal(weekSegments(x, '2026-01-04', 1)[0].start, null)
  assert.equal(x.tasks[0].due, null)
  assert.throws(() => shiftDate('2026-02-30', 1))
})
test('task dates stay inside the storage range while overnight segments can end later', () => {
  for (const date of ['0999-12-31', '2026-02-29', '9999-12-29', '10000-01-01', '']) {
    assert.equal(isTaskDate(date), false)
    assert.throws(() => r(s, { ...task, type: 'edit-task', due: date }), /Choose a date/)
    assert.throws(() => r(s, { type: 'schedule', id: 't', schedule: { ...task.schedule, date } }), /Choose a date/)
  }
  const x = r(s, { ...task, type: 'edit-task', due: '1000-01-01',
    schedule: { date: '9999-12-28', start: 1439, duration: 1440 } })
  assert.deepEqual(weekSegments(x, '9999-12-28', 3).map(e => [e.date, e.start, e.end]), [
    ['9999-12-28', 1439, 1440], ['9999-12-29', 0, 1439],
  ])
  assert.throws(() => shiftDate('9999-12-31', 1), /Choose a date/)
})
test('timed events require whole minutes, an explicit date and a matching duration', () => {
  const schedule = (start, duration, date = '2028-02-29') =>
    r(s, { type: 'schedule', id: 't', schedule: { date, start, duration } }).tasks[0].schedule
  assert.equal(schedule(0, 1).start, 0)
  assert.equal(schedule(1439, 1440).duration, 1440)
  assert.throws(() => schedule(0, 1, null))
  for (const [start, duration] of [[-1, 1], [1440, 1], [1, 0], [1, 1441], [0, null], [null, 30], [0, 1.5]]) {
    assert.throws(() => schedule(start, duration))
  }
})
test('recurrence at the end of the supported range is atomic, including offset due dates', () => {
  const complete = { type: 'set-complete', id: 't', done: true, successorId: 'next' }
  for (const [repeat, date, due] of [
    ['daily', '9999-12-28', null], ['weekly', null, '9999-12-28'],
    ['monthly', '9999-12-01', null], ['daily', '9999-12-26', '9999-12-28'],
    ['weekly', '9999-12-20', '9999-12-26'],
  ]) {
    const board = r(s, { ...task, type: 'edit-task', repeat, due,
      schedule: date && { ...task.schedule, date } })
    const before = structuredClone(board)
    assert.throws(() => r(board, complete), /Choose a date/)
    assert.deepEqual(board, before)
  }
  const board = r(s, { ...task, type: 'edit-task', repeat: 'weekly', due: '9999-12-21',
    schedule: { ...task.schedule, date: '9999-12-20' } })
  const [, next] = r(board, complete).tasks
  assert.equal(next.schedule.date, '9999-12-27')
  assert.equal(next.due, '9999-12-28')
})
test('monthly recurrence clamps dates and never duplicates successor', () => {
  const a = {
    ...task,
    type: 'edit-task',
    repeat: 'monthly',
    due: '2026-01-31',
    schedule: null,
  }
  let x = r(s, a)
  x = r(x, { type: 'set-complete', id: 't', done: true, successorId: 'next' })
  assert.equal(x.tasks[1].due, '2026-02-28')
  x = r(x, { type: 'set-complete', id: 't', done: false })
  x = r(x, { type: 'set-complete', id: 't', done: true, successorId: 'another' })
  assert.equal(x.tasks.length, 2)
})
test('adapters return copies and reject stale revisions', async () => {
  const a = createMemoryAdapter(s),
    b = await a.getState()
  b.tasks[0].title = 'not saved'
  assert.equal((await a.getState()).tasks[0].title, task.title)
  await a.mutate({
    expectedRevision: s.revision,
    action: { type: 'set-star', id: 't', star: true },
  })
  await assert.rejects(
    a.mutate({
      expectedRevision: s.revision,
      action: { type: 'set-star', id: 't', star: false },
    }),
    { code: 'conflict' },
  )
})
