export const NONE = 'none',
  S = '@starred'
export const PRIORITIES = ['high', 'normal', 'low'],
  REPEATS = ['none', 'daily', 'weekly', 'monthly']
// The final three days are reserved for the exclusive end of a three-day view.
export const MIN_TASK_DATE = '1000-01-01'
export const MAX_TASK_DATE = '9999-12-28'
export const taskDateMessage = `Choose a date between ${MIN_TASK_DATE} and ${MAX_TASK_DATE}.`
const iso = /^\d{4}-\d{2}-\d{2}$/
export function isDate(v) {
  if (typeof v !== 'string' || !iso.test(v)) return false
  const d = new Date(v + 'T00:00:00Z')
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === v
}
export function isTaskDate(value) {
  return isDate(value) && value >= MIN_TASK_DATE && value <= MAX_TASK_DATE
}
function taskDate(value) {
  if (!isTaskDate(value)) throw Error(taskDateMessage)
  return value
}
const dateCheck = (v) => {
  if (!isDate(v)) throw Error('Use a valid calendar date.')
  return v
}
function isoDay(d) {
  if (d.getUTCFullYear() < 0 || d.getUTCFullYear() > 9999) throw Error(taskDateMessage)
  return d.toISOString().slice(0, 10)
}
export function shiftDate(v, num) {
  const d = new Date(dateCheck(v) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + num)
  return isoDay(d)
}
export function today(zone) {
  const p = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  return ['year', 'month', 'day'].map((k) => p.find((a) => a.type === k).value).join('-')
}
export const clock = (n) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
export function minutes(v) {
  const m = /^(\d{2}):(\d{2})$/.exec(v)
  if (!m || +m[1] > 23 || +m[2] > 59) throw Error('Use a valid time.')
  return +m[1] * 60 + +m[2]
}
export function newId() {
  return globalThis.crypto.randomUUID()
}
export function emptyState() {
  return { revision: 0, lists: [], tasks: [], stars: [] }
}
const assert = (ok, msg) => {
  if (!ok) throw Error(msg)
}
function txt(v, msg, max) {
  assert(typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max, msg)
  return v.trim()
}
function nextRepeat(date, rule) {
  if (rule === 'daily' || rule === 'weekly') return shiftDate(date, rule === 'daily' ? 1 : 7)
  if (rule !== 'monthly') return null
  const a = new Date(dateCheck(date) + 'T00:00:00Z'),
    day = a.getUTCDate()
  a.setUTCDate(1)
  a.setUTCMonth(a.getUTCMonth() + 1)
  const end = new Date(a)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  a.setUTCDate(Math.min(day, end.getUTCDate()))
  return isoDay(a)
}
function validSchedule(x) {
  if (x === null) return null
  assert(x && typeof x === 'object', 'Choose a schedule.')
  const date = taskDate(x.date)
  const { start, duration } = x
  assert(
    (start === null && duration === null) ||
      (Number.isInteger(start) &&
        start >= 0 &&
        start < 1440 &&
        Number.isInteger(duration) &&
        duration > 0 &&
        duration <= 1440),
    'Use a valid calendar time and a duration of 1–1440 minutes.',
  )
  return { date, start, duration }
}
export const canSee = (s, t) =>
  !!t &&
  !t.deletedAt &&
  (!t.parentId ||
    canSee(
      s,
      s.tasks.find((x) => x.id === t.parentId),
    ))
export const isDone = (t) => t.completedAt !== null
// The model permits one level of subtasks. Missing or inconsistent parents fail closed.
export function visibleTasks({ tasks, lists }) {
  const parents = new Map(tasks.map((task) => [task.id, task]))
  const listIds = new Set(lists.map((list) => list.id))
  return tasks.filter((task) => {
    if (task.deletedAt || !listIds.has(task.listId)) return false
    if (!task.parentId) return true
    const parent = parents.get(task.parentId)
    return parent && !parent.parentId && !parent.deletedAt &&
      parent.scope === task.scope && parent.listId === task.listId
  })
}
export const tasksIn = (s, listId) =>
  visibleTasks(s).filter((t) => t.listId === listId)
// Always check the whole list, including completed tasks, regardless of view filters.
export const isListEmpty = (state, listId) => tasksIn(state, listId).length === 0
export function openStars(s) {
  const stars = new Set(s.stars)
  return visibleTasks(s).filter((t) => stars.has(t.id) && !isDone(t))
}
const normal = (v) => String(v).normalize('NFKC').toLocaleLowerCase().trim()
export function search(s, q, names = new Map(s.lists.map((l) => [l.id, l.name])), candidates = visibleTasks(s)) {
  const terms = normal(q).split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  const matches = []
  for (const task of candidates) {
    const text = normal([task.title, task.notes, names.get(task.listId), task.scope].join(' '))
    if (terms.every((term) => text.includes(term))) matches.push(task)
    if (matches.length === 100) break
  }
  return matches
}
export function weekSegments(s, from, days) {
  const end = shiftDate(from, days)
  return visibleTasks(s)
    .filter((t) => !isDone(t) && t.schedule)
    .flatMap((t) => {
      const x = t.schedule
      if (x.start === null)
        return x.date >= from && x.date < end
          ? [{ task: t, date: x.date, start: null, end: null, continued: false }]
          : []
      let date = x.date,
        a = x.start,
        remaining = x.duration,
        continued = false,
        out = []
      while (remaining > 0) {
        const take = Math.min(1440 - a, remaining)
        if (date >= from && date < end)
          out.push({ task: t, date, start: a, end: a + take, continued })
        date = shiftDate(date, 1)
        a = 0
        remaining -= take
        continued = true
      }
      return out
    })
}
function place(seq, id, target, before) {
  const ix = seq.findIndex((x) => x.id === id),
    j = seq.findIndex((x) => x.id === target)
  assert(ix !== -1 && j !== -1, 'The item was not found.')
  if (ix === j) return
  const [x] = seq.splice(ix, 1),
    at = seq.findIndex((y) => y.id === target)
  seq.splice(at + (before ? 0 : 1), 0, x)
}
export function reduce(s, a, now = new Date().toISOString()) {
  const d = structuredClone(s)
  const get = (id) => {
    const t = d.tasks.find((t) => t.id === id)
    assert(canSee(d, t), 'This task is unavailable.')
    return t
  }
  const list = (id) => {
    const l = d.lists.find((l) => l.id === id)
    assert(l, 'This list is unavailable.')
    return l
  }
  const ensureId = (id, arr) => {
    assert(
      typeof id === 'string' &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(id) &&
        !arr.some((x) => x.id === id),
      'Item ID is invalid or already used.',
    )
    return id
  }
  const listName = (name, id) => {
    const n = txt(name, 'List names must be 1–70 characters.', 70)
    assert(
      !['s', 'starred'].includes(normal(n)) &&
        !d.lists.some((l) => l.id !== id && normal(l.name) === normal(n)),
      'Choose a different list name.',
    )
    return n
  }
  const assign = (t, v) => {
    t.title = txt(v.title, 'A task title of 1–160 characters is required.', 160)
    assert(
      typeof v.notes === 'string' && v.notes.length <= 5000,
      'Notes must be 5000 characters or less.',
    )
    t.notes = v.notes
    assert(['work', 'personal'].includes(v.scope), 'Choose a task section.')
    assert(PRIORITIES.includes(v.priority), 'Choose a priority.')
    assert(REPEATS.includes(v.repeat), 'Choose a repeat pattern.')
    t.scope = v.scope
    t.priority = v.priority
    t.repeat = v.repeat
    t.due = v.due === null ? null : taskDate(v.due)
    t.schedule = validSchedule(v.schedule ?? null)
    assert(
      t.repeat === 'none' || t.due || t.schedule,
      'Repeating tasks need a due date or schedule.',
    )
  }
  switch (a.type) {
    case 'new-list':
      d.lists.push({ id: ensureId(a.id, d.lists), name: listName(a.name) })
      break
    case 'rename-list':
      list(a.id).name = listName(a.name, a.id)
      break
    case 'remove-list':
      list(a.id)
      assert(isListEmpty(d, a.id), 'Only completely empty lists can be removed.')
      d.lists = d.lists.filter((x) => x.id !== a.id)
      break
    case 'reorder-list':
      place(d.lists, a.id, a.target, a.before)
      break
    case 'add-task': {
      const t = {
        id: ensureId(a.id, d.tasks),
        listId: list(a.listId).id,
        parentId: a.parentId ?? null,
        completedAt: null,
        createdAt: now,
      }
      if (t.parentId) {
        const parent = get(t.parentId)
        assert(parent.listId === t.listId, 'Subtask and parent must share a list.')
        assert(!parent.parentId, 'Subtasks can have only one level.')
      }
      assign(t, a)
      if (t.parentId)
        assert(t.scope === get(t.parentId).scope, 'Subtask and parent must share a section.')
      d.tasks.push(t)
      break
    }
    case 'edit-task': {
      const t = get(a.id)
      assign(t, a)
      if (t.parentId)
        assert(t.scope === get(t.parentId).scope, 'Subtask and parent must share a section.')
      for (const x of d.tasks.filter((x) => x.parentId === t.id)) x.scope = t.scope
      break
    }
    case 'set-star': {
      const t = get(a.id),
        set = new Set(d.stars)
      if (a.star) set.add(t.id)
      else set.delete(t.id)
      d.stars = [...set]
      break
    }
    case 'set-complete': {
      const t = get(a.id)
      if (!a.done) {
        t.completedAt = null
        break
      }
      if (isDone(t)) break
      t.completedAt = now
      if (t.repeat !== 'none' && !t.successorId) {
        const base = t.schedule?.date ?? t.due,
          next = taskDate(nextRepeat(base, t.repeat)),
          diff = Math.round(
            (+new Date(next + 'T00:00:00Z') - +new Date(base + 'T00:00:00Z')) / 86400000,
          )
        const n = {
          ...t,
          id: ensureId(a.successorId, d.tasks),
          completedAt: null,
          createdAt: now,
          successorId: null,
          schedule: t.schedule ? { ...t.schedule, date: next } : null,
          due: t.due ? taskDate(shiftDate(t.due, diff)) : null,
        }
        t.successorId = n.id
        d.tasks.push(n)
        if (d.stars.includes(t.id)) d.stars.push(n.id)
      }
      break
    }
    case 'remove-task':
      get(a.id).deletedAt = now
      break
    case 'move-task': {
      const t = get(a.id),
        old = t.listId
      list(a.listId)
      assert(!t.parentId || old === a.listId, 'Move the parent to move its subtasks.')
      t.listId = a.listId
      if (a.scope) {
        assert(['work', 'personal'].includes(a.scope), 'Unknown scope.')
        t.scope = a.scope
      }
      if (t.parentId)
        assert(
          t.scope === get(t.parentId).scope,
          'Move the parent to change the subtask section.',
        )
      for (const x of d.tasks.filter((x) => x.parentId === t.id)) {
        x.listId = t.listId
        x.scope = t.scope
      }
      if (a.target) {
        const other = get(a.target)
        assert(
          other.listId === t.listId &&
            other.parentId === t.parentId &&
            other.scope === t.scope,
          'Choose a task in the same group.',
        )
        place(d.tasks, t.id, other.id, a.before)
      }
      break
    }
    case 'schedule':
      get(a.id).schedule = validSchedule(a.schedule)
      break
    default:
      throw Error('Unknown task action.')
  }
  d.revision = s.revision + 1
  return d
}
