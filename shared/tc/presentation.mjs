import { isDone, PRIORITIES } from './model.mjs'

const titles = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function byCreated(a, b, direction) {
  const left = Date.parse(a.createdAt)
  const right = Date.parse(b.createdAt)
  if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0
  if (!Number.isFinite(right)) return -1
  return (left - right) * direction
}

const compare = {
  az: (a, b) => titles.compare(a.title, b.title),
  za: (a, b) => titles.compare(b.title, a.title),
  oldest: (a, b) => byCreated(a, b, 1),
  latest: (a, b) => byCreated(a, b, -1),
  priority: (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority),
  status: (a, b) => Number(isDone(a)) - Number(isDone(b)),
}

// Always start with authorized, visible tasks. Preserve manual order for ties.
export function projectTasks(tasks, { sort, statuses = [], priorities = [] }) {
  if (!sort && !statuses.length && !priorities.length) return tasks
  const levels = priorities.map((value) => value.toLowerCase())
  const matches = tasks.filter(
    (task) =>
      (!statuses.length || statuses.includes(isDone(task) ? 'Completed' : 'Open')) &&
      (!levels.length || levels.includes(task.priority)),
  )
  return sort ? matches.sort(compare[sort]) : matches
}
