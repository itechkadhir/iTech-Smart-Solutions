import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, visible } from '../../backend/tc/policy.mjs'
import { emptyState, isListEmpty } from '../../shared/tc/model.mjs'
import { taskSaves } from '../../frontend/src/tc/taskSaves.mjs'

const list = { type: 'new-list', id: 'list', name: 'Visits' }
const task = {
  type: 'add-task', id: 'job', listId: list.id, title: 'Inspection', notes: '',
  priority: 'normal', scope: 'work', repeat: 'none', due: null, schedule: null,
}
const remove = { type: 'remove-list', id: list.id }
const completed = { type: 'set-complete', id: task.id, done: true }
const one = apply(apply(emptyState(), list), task)
const child = apply(one, { ...task, parentId: task.id, id: 'child' })

test('completed tasks block removal and deleted parents hide their subtasks and stars', () => {
  const done = apply(child, completed)
  assert.equal(isListEmpty(done, list.id), false)
  assert.throws(() => apply(done, remove), { tcStatus: 400 })
  const starred = apply(done, { type: 'set-star', id: 'child', star: true })
  const hidden = apply(starred, { type: 'remove-task', id: task.id })
  assert.equal(isListEmpty(hidden, list.id), true)
  const archived = apply(hidden, remove)
  assert.deepEqual(archived.tasks, hidden.tasks)
  assert.deepEqual(visible(archived), { ...emptyState(), revision: hidden.revision + 1 })
})

test('completed rows and subtasks consume slots, hidden history frees them, recurrence is atomic', () => {
  const tasks = Array.from({ length: 2000 }, (_, i) => ({ ...one.tasks[0], id: 'row-' + i }))
  tasks[0] = { ...one.tasks[0], repeat: 'weekly', due: '2028-01-01' }
  tasks[1].parentId = tasks[0].id
  tasks[2].completedAt = '2027-12-01T00:00:00.000Z'
  const full = { ...one, tasks }
  assert.throws(() => apply(full, { ...task, id: 'extra' }), { tcStatus: 422 })
  assert.throws(() => apply(full, completed), { tcStatus: 422 })
  assert.equal(full.tasks[0].completedAt, null)
  const freed = apply(full, { type: 'remove-task', id: 'row-2' })
  const again = apply(freed, completed)
  assert.equal(visible(again).tasks.length, 2000)
  assert.equal(again.tasks.at(-1).due, '2028-01-08')
  const hidden = apply(again, { type: 'remove-task', id: task.id })
  assert.equal(visible(hidden).tasks.length, 1998)
  const replaced = apply(apply(hidden, { ...task, id: 'extra1' }), { ...task, id: 'extra2' })
  assert.equal(visible(replaced).tasks.length, 2000)
  assert.throws(() => apply(replaced, { ...task, id: 'extra3' }), { tcStatus: 422 })
})

test('100 lists remain the limit and only a successful removal frees a slot', () => {
  const full = { ...one, lists: Array.from({ length: 99 }, (_, i) => ({ id: 'id' + i, name: 'List ' + i })).concat(one.lists) }
  const next = { ...list, name: 'Next', id: 'new' }
  assert.throws(() => apply(full, next), { tcStatus: 422 })
  assert.throws(() => apply(full, remove), { tcStatus: 400 })
  const result = apply(apply(full, { ...remove, id: 'id1' }), next)
  assert.equal(result.lists.length, 100)
  assert.deepEqual(result.tasks, one.tasks)
})

test('capacity errors keep the confirmed board and use the existing save error channel', async () => {
  const adapter = { async mutate() { throw Object.assign(Error('Refused'), { status: 422 }) } }
  const saves = taskSaves(adapter, () => one, board => assert.equal(board, one))
  assert.match(await saves.enqueue(list), /100 lists/)
  assert.match(await saves.enqueue(task), /2,000 tasks/)
  assert.match(await saves.enqueue(completed), /2,000 tasks/)
  assert.equal(await saves.enqueue({ ...completed, done: false }), 'Refused')
})
