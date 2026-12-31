const conflict = 'The board changed. Review the refreshed view.'
const uncertain = 'Could not confirm the save. Check the board before retrying.'

function sameSchedule(left, right) {
  return left?.date === right?.date && left?.start === right?.start && left?.duration === right?.duration
}

function sameDetails(task, draft) {
  return task && task.title === draft.title.trim() && task.notes === draft.notes &&
    task.listId === draft.listId && task.parentId === draft.parentId &&
    task.scope === draft.scope && task.priority === draft.priority &&
    task.repeat === draft.repeat && task.due === draft.due && sameSchedule(task.schedule, draft.schedule)
}

// After a conflict, an explicit retry can use a newer board revision only if
// the record the form was based on is still current.
function canRetryDraft(board, original, action) {
  if (action.type === 'save-hold' || action.type === 'remove-hold') {
    const hold = board.holds.find(item => item.id === action.id)
    if (!original) return action.intent === 'move' ? !!hold : !hold
    return hold && hold.title === original.title && sameSchedule(hold.schedule,original.schedule)
  }
  if (!original) return true
  if (action.type.endsWith('-list'))
    return board.lists.find(list => list.id === original.id)?.name === original.name
  const current = board.tasks.find(task => task.id === original.id)
  if (action.type === 'set-reminder' || action.type === 'clear-reminder') {
    if (current?.reminder?.date !== original.reminder?.date ||
        current?.reminder?.minute !== original.reminder?.minute) return false
  }
  return sameDetails(current, original)
}

function confirmed(board, action) {
  const task = board.tasks.find(item => item.id === action.id)
  switch (action.type) {
    case 'new-list':
    case 'rename-list':
      return board.lists.some(list => list.id === action.id && list.name === action.name.trim())
    case 'add-task':
    case 'edit-task':
      return sameDetails(task, action)
    case 'set-star':
      return task && board.stars.includes(action.id) === action.star
    case 'set-complete':
      return task && (task.completedAt !== null) === action.done
    case 'rename-task':
      return task?.title === action.title.trim()
    case 'set-repeat':
      return task?.repeat === action.repeat
    case 'set-reminder':
      return task?.reminder?.date === action.date && task.reminder.minute === action.minute
    case 'clear-reminder':
      return task && !task.reminder
    case 'save-hold':
      return board.holds.some(item => item.id === action.id && item.title === action.title.trim() &&
        sameSchedule(item.schedule, action.schedule))
    case 'schedule':
      return task && sameSchedule(task.schedule, action.schedule)
    default:
      // A missing record or a new order alone cannot identify who changed it.
      return false
  }
}

function validBoard(board) {
  return Number.isSafeInteger(board?.revision) && Array.isArray(board.tasks) &&
    Array.isArray(board.lists) && Array.isArray(board.stars)
}

async function persist(adapter, previous, action) {
  const expectedRevision = previous.revision
  let stale = false
  try {
    const board = await adapter.mutate({ expectedRevision, action })
    if (validBoard(board) && board.revision === expectedRevision + 1) return { board }
  } catch (error) {
    stale = error.code === 'conflict'
    if (error.code === 'paused') return { board: previous, error: 'Not saved. Please try again.' }
    if (error.status === 422 && (action.type === 'new-list' || action.type === 'add-task' ||
        (action.type === 'set-complete' && action.done))) {
      const message = action.type === 'new-list'
        ? 'This board has reached the limit of 100 lists. Remove an empty list before retrying.'
        : 'This board has reached the limit of 2,000 tasks, including completed tasks and subtasks.'
      return { board: previous, error: message }
    }
    // Only the server knows whether a reopened task already has a successor.
    if (error.status === 400 && action.type === 'set-complete' && action.done) {
      const task = previous.tasks.find(item => item.id === action.id)
      if (task && task.repeat !== 'none')
        return { board: previous, error: 'Not completed. Check the next occurrence’s due date and schedule.' }
    }
    if (!stale && error.code !== 'transient')
      return { board: previous, error: error.message || 'Unable to save.' }
  }

  // A lost response can follow a successful commit. Read back once, never
  // replay a mutation automatically. A create keeps its unique ID on retry.
  try {
    const board = await adapter.getState()
    if (validBoard(board) && board.revision >= expectedRevision) {
      const created = action.type === 'add-task' || action.type === 'new-list' ||
        (action.type === 'save-hold' && !action.intent)
      const advanced = board.revision > expectedRevision
      if (advanced && (created || (!stale && board.revision === expectedRevision + 1)) &&
          confirmed(board, action)) return { board, refreshed: true }
      return { board, error: stale || advanced ? conflict : 'Not saved. Please try again.' }
    }
  } catch {
    // Both the write and the read may have lost connectivity.
  }
  return { board: previous, error: uncertain }
}

// Use the revision returned by each confirmed write for the next action.
// A failed action may invalidate everything behind it, including a form.
export function taskSaves(adapter, getBoard, finish) {
  const queue = []
  let navigate
  async function drain() {
    let board = getBoard()
    // Keep confirmed intents visible to later clicks until the board is redrawn.
    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i]
      const { action, original } = entry
      const result = canRetryDraft(board, original, action)
        ? await persist(adapter, board, action)
        : { board, error: 'This record changed elsewhere. Copy your edits and reopen it to review the latest version.' }
      if (queue[i] !== entry) return // Board unmounted or access revoked.
      board = result.board
      if (result.error) {
        const message = result.error + (i + 1 < queue.length ? ' Later changes were cancelled. Please retry.' : '')
        for (const item of queue.splice(0)) item.resolve(message)
        navigate = undefined
        finish(board, action, message, false)
        return
      }
      entry.resolve('')
      if (i + 1 === queue.length) {
        queue.length = 0
        finish(board, action, '', i === 0 && action.type === 'set-star' && !result.refreshed)
        const next = navigate
        navigate = undefined
        next?.()
      }
    }
  }

  return {
    get pending() { return queue.length > 0 },
    afterSave(next) {
      if (queue.length) navigate = next
      else next()
    },
    latest(type, id) {
      return queue.findLast(entry => entry.action.type === type && entry.action.id === id)?.action
    },
    // Arrow keys move relative to the last requested order, including moves
    // still waiting for a response. Never mutate the confirmed board.
    adjacent(items, type, id, before) {
      const ids = items.map(item => item.id)
      for (const { action } of queue) {
        if (action.type !== type || !ids.includes(action.target)) continue
        const from = ids.indexOf(action.id)
        if (from === -1) continue
        ids.splice(from, 1)
        ids.splice(ids.indexOf(action.target) + (action.before ? 0 : 1), 0, action.id)
      }
      const index = ids.indexOf(id)
      return index < 0 ? undefined : ids[index + (before ? -1 : 1)]
    },
    enqueue(action, original) {
      return new Promise(resolve => {
        queue.push({ action, original, resolve })
        if (queue.length === 1) void drain()
      })
    },
    clear() {
      navigate = undefined
      for (const item of queue.splice(0)) item.resolve('Board closed.')
    },
  }
}
