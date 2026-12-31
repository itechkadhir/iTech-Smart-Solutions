import { randomUUID } from 'node:crypto'
import { reduce, canSee, isTaskDate, visibleTasks } from '../../shared/tc/model.mjs'

export function requireThat(ok, status = 400) {
  if (!ok) throw Object.assign(Error('Operation refused'), { tcStatus: status })
}
export const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
const fields = 'id listId parentId title notes scope priority due repeat schedule'
const shapes = new Map(
  Object.entries({
    'new-list': 'id name',
    'rename-list': 'id name',
    'remove-list': 'id',
    'reorder-list': 'id target before',
    'add-task': fields,
    'edit-task': fields,
    'set-star': 'id star',
    'set-complete': 'id done',
    'remove-task': 'id',
    'move-task': 'id listId scope target before',
    schedule: 'id schedule',
  }),
)
const r2Shapes = new Map([
  ...shapes,
  ['add-task', fields + ' afterId'],
  ['rename-task', 'id title'],
  ['set-reminder', 'id date minute'],
  ['clear-reminder', 'id'],
  ['set-repeat', 'id repeat'],
  ['schedule', 'id schedule intent'],
  ['quick-schedule', 'id preset'],
  ['save-hold', 'id title schedule intent'],
  ['remove-hold', 'id'],
])

function only(object, keys) {
  requireThat(object && typeof object === 'object' && !Array.isArray(object))
  const allowed = keys.split(' ')
  requireThat(Object.keys(object).every((k) => allowed.includes(k)))
}
export function checkRequest(body, r2 = false) {
  const allowed = r2 === true ? r2Shapes : shapes
  only(body, 'expectedRevision action')
  const { action: a, expectedRevision } = body
  requireThat(
    Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 && allowed.has(a?.type),
  )
  only(a, 'type ' + allowed.get(a.type))
  requireThat(validId(a.id))
  if ('intent' in a) requireThat(a.intent === 'move' || a.intent === 'edit')
  for (const key of ['listId', 'target', 'parentId', 'afterId']) {
    if (key in a && !(key === 'parentId' && a[key] === null)) requireThat(validId(a[key]))
  }
  if ('scope' in a) requireThat(['work', 'personal'].includes(a.scope))
  if ('schedule' in a && a.schedule !== null) only(a.schedule, 'date start duration')
  if (a.type === 'set-star') requireThat(typeof a.star === 'boolean')
  if (a.type === 'set-complete') requireThat(typeof a.done === 'boolean')
  if (a.type === 'reorder-list' || 'target' in a)
    requireThat(validId(a.target) && a.target !== a.id && typeof a.before === 'boolean')
  else requireThat(!('before' in a))
  for (const value of Object.values(a))
    if (typeof value === 'string') requireThat(value.isWellFormed())
}

export function visible(state) {
  const tasks = visibleTasks(state)
  const ids = new Set(tasks.map((t) => t.id))
  return {
    ...state,
    tasks: tasks.map(({ successorId: _private, ...visibleTask }) => visibleTask),
    stars: state.stars.filter((id) => ids.has(id)),
  }
}

// The store supplies only the authenticated member's private board in the active workspace.
export function apply(state, action) {
  const a = { ...action }
  const task = (id) => {
    const t = state.tasks.find((item) => item.id === id)
    requireThat(canSee(state, t), 404)
    return t
  }
  const list = (id) =>
    requireThat(
      state.lists.some((l) => l.id === id),
      404,
    )
  if (a.type !== 'new-list' && a.type !== 'add-task') {
    if (a.type.endsWith('-list')) list(a.id)
    else list(task(a.id).listId)
  }
  if (a.type === 'reorder-list') list(a.target)
  if (['add-task', 'edit-task', 'move-task'].includes(a.type)) list(a.listId)
  if (a.parentId) task(a.parentId)
  if (a.type === 'edit-task') {
    const old = task(a.id)
    requireThat(old.listId === a.listId && old.parentId === (a.parentId ?? null))
  }
  if (a.type === 'move-task' && a.target) requireThat(task(a.target).listId === a.listId)
  if (a.type === 'set-complete') a.successorId = randomUUID()
  if (a.type === 'schedule') {
    const old = task(a.id).schedule
    if (old?.start != null && a.schedule?.start != null)
      requireThat(old.duration === a.schedule.duration)
  }
  let next
  try {
    next = reduce(state, a)
  } catch {
    requireThat(false)
  }
  // A deleted parent hides its subtasks even when they have no deletedAt of their own.
  requireThat(visibleTasks(next).length <= 2000 && next.lists.length <= 100, 422)
  const byId = new Map(next.tasks.map((task) => [task.id, task]))
  for (const t of next.tasks) {
    requireThat(t.repeat === 'none' || t.due || t.schedule)
    for (const date of [t.due, t.schedule?.date])
      if (date) requireThat(isTaskDate(date))
    if (t.parentId) {
      const parent = byId.get(t.parentId)
      requireThat(
        parent && !parent.parentId && parent.scope === t.scope && parent.listId === t.listId,
      )
    }
  }
  return next
}
