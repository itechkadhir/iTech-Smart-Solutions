import { isTaskDate, shiftDate, today } from '../../shared/tc/model.mjs'
import { apply, requireThat } from './policy.mjs'
import { saveHold, saveReminder } from './r2Storage.mjs'

// The store passes only visible tasks from the current, locked private board.
function task(state, id) {
  const current = state.tasks.find(item => item.id === id)
  requireThat(current, 404)
  return current
}

export function quickDate(base, preset) {
  if (preset === 'tomorrow') return shiftDate(base, 1)
  if (preset === 'day-after') return shiftDate(base, 2)
  requireThat(preset === 'week')
  const weekday = new Date(base + 'T00:00:00Z').getUTCDay()
  return shiftDate(base, (8 - weekday) % 7 || 7)
}

function anchoredAdd(state, action) {
  const anchor = task(state, action.afterId)
  requireThat(anchor.listId === action.listId && anchor.scope === action.scope &&
    anchor.parentId === (action.parentId ?? null))
  const next = apply(state, action)
  const added = next.tasks.pop()
  next.tasks.splice(state.tasks.indexOf(anchor) + 1, 0, added)
  return next
}

// Return the new task state, or null when only metadata was written under the board lock.
// Keep reminders out of task JSON so recurring successors cannot inherit them.
export async function applyR2(db, owner, state, action, zone) {
  const { id, type } = action
  switch (type) {
    case 'add-task':
      return action.afterId ? anchoredAdd(state, action) : apply(state, action)
    case 'rename-task':
    case 'set-repeat': {
      const field = type === 'rename-task' ? 'title' : 'repeat'
      return apply(state, { ...task(state, id), type: 'edit-task', [field]: action[field] })
    }
    case 'quick-schedule': {
      const current = task(state, id)
      const date = quickDate(today(zone), action.preset)
      return apply(state, { type: 'schedule', id,
        schedule: { date, start: 420, duration: current.schedule?.duration ?? 30 } })
    }
    case 'schedule':
      if (action.intent === 'edit') {
        requireThat('schedule' in action)
        return apply(state, { ...task(state, id), type: 'edit-task', schedule: action.schedule })
      }
      return apply(state, action)
    case 'set-reminder':
    case 'clear-reminder':
      task(state, id)
      if (type === 'set-reminder') {
        requireThat(isTaskDate(action.date) && Number.isInteger(action.minute) &&
          action.minute >= 0 && action.minute < 1440)
      }
      await saveReminder(db, owner, action)
      break
    case 'save-hold':
    case 'remove-hold':
      await saveHold(db, owner, action)
      break
    default:
      return apply(state, action)
  }
  return null
}
