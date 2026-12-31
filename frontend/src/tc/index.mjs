import {
  S,
  reduce,
  openStars,
  visibleTasks,
  tasksIn,
  isListEmpty,
  weekSegments,
  today,
  MIN_TASK_DATE,
  MAX_TASK_DATE,
  isTaskDate,
  taskDateMessage,
  shiftDate,
  clock,
  minutes,
  newId,
  isDone,
  PRIORITIES,
  REPEATS,
  canSee,
} from '../../../shared/tc/model.mjs'
import { projectTasks } from '../../../shared/tc/presentation.mjs'
import stylesheet from './module.css?url&no-inline'
import { bindGrip } from '../grip.mjs'
import { appendRowGroups } from './rowGroups.mjs'
import { calendarRange, eventTimes, fitTimedEvents, positionEvents, zoneClock } from './calendar.mjs'
import { calendarCard, holdSegments, enableHoldSlots, timeLabel, dayName, rangeLabel } from './calendarR2.mjs'
import { calendarPanel } from './r2Dialogs.mjs'
import { layoutTaskEditor } from './taskEditor.mjs'
import { taskSaves } from './taskSaves.mjs'
import { showTaskView } from './taskView.mjs'
import { icon } from './taskElements.mjs'
import { taskControls, reminderText, taskPanel, layoutPanel } from './r2.mjs'
import { restoreBoardFocus, setupListTabs, setupSearch, showBoardDialog } from './keyboard.mjs'

const node = (tag, text) => {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  return e
}
const append = (p, ...xs) => {
  p.append(...xs.filter(Boolean))
  return p
}
const cls = (t, c, text) => {
  const e = node(t, text)
  e.className = c
  return e
}
const button = (text, click, label) => {
  const e = node('button', text)
  e.type = 'button'
  if (label) e.setAttribute('aria-label', label)
  if (click) e.addEventListener('click', click)
  return e
}
const field = (tag, type, value) => {
  const e = node(tag)
  if (type) e.type = type
  if (type === 'date') {
    e.min = MIN_TASK_DATE
    e.max = MAX_TASK_DATE
  }
  if (value !== undefined) e.value = value
  return e
}
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
function dayLabel(date, currentDay) {
  if (!date) return '—'
  if (date === currentDay) return 'Today'
  if (date === shiftDate(currentDay, 1)) return 'Tomorrow'
  return shortDate.format(new Date(date)) + (date.slice(0, 4) === currentDay.slice(0, 4) ? '' : ' ' + date.slice(0, 4))
}
function scheduleLabel(schedule) {
  if (!schedule) return '—'
  if (schedule.start === null) return 'All day'
  const hour = Math.floor(schedule.start / 60)
  return (hour % 12 || 12) + ':' + clock(schedule.start).slice(3) + (hour < 12 ? ' AM' : ' PM')
}
function countBadge(count) {
  const badge = cls('span', 'count', count)
  badge.setAttribute('aria-hidden', 'true')
  return badge
}
function label(text, field) {
  return append(node('label'), node('span', text), field)
}
function select(values, value) {
  const e = node('select')
  for (const [k, v] of values) {
    const o = node('option', v)
    o.value = k
    e.append(o)
  }
  e.value = value
  return e
}
function grip(root, name, getTargets, onDrop, onKey) {
  const g = button('⠿', null, name + '; use arrow keys to move')
  g.className = 'grip'
  g.title = 'Press and hold on touch, or use arrow keys'
  bindGrip(g, root, getTargets, onDrop, onKey)
  return g
}
export async function mountTasksCalendar(
  container,
  {
    enabled = false,
    r2 = false,
    canWrite = false,
    adapter,
    initialTab,
    initialTaskId,
    initialBoard,
    onTools,
    onTab,
    timeZone = 'Etc/UTC',
    scopeLabels = ['Work', 'Personal'],
  } = {},
) {
  if (enabled !== true) {
    container.hidden = true
    return { destroy() {} }
  }
  if (
    !adapter ||
    typeof adapter.getState !== 'function' ||
    typeof adapter.mutate !== 'function'
  )
    throw Error('A Tasks & Calendar host adapter is required.')
  container.hidden = false
  const root = container.shadowRoot ?? container.attachShadow({ mode: 'open' })
  root.replaceChildren()
  const css = node('link'),
    shell = node('main'),
    toolbar = node('div'),
    app = cls('div', 'board-content')
  css.rel = 'stylesheet'
  css.href = stylesheet
  root.append(css, shell)
  let state,
    tab = initialTab === 'calendar' ? 'calendar' : 'tasks',
    listId = S,
    focusId = null,
    wanted = '',
    date = today(timeZone),
    count = r2 && window.matchMedia('(max-width: 690px)').matches ? 1 : 3,
    doneOpen = false,
    openExpanded = true,
    connectionMessage = '',
    activeForm = null,
    dead = false,
    message = ''
  const bounds = ['work', 'personal']
  const saves = taskSaves(adapter, () => state, finishSave)
  const scopeName = (k) => scopeLabels[bounds.indexOf(k)] ?? k
  function setTab(next) {
    if (next !== tab) {
      saves.afterSave(() => {
        tab = next
        onTab(next)
        render()
      })
    }
  }
  function revealTask(id, board) {
    if (dead) return false
    if (saves.pending || state?.revision > board.revision) board = state
    const task = board.tasks.find((item) => item.id === id)
    if (!task || !canSee(board, task)) return false
    state = board
    if (tab === 'calendar') saves.afterSave(() => onTab('tasks/' + id, state))
    else showTask(task)
    return true
  }
  async function openTask(id) {
    return revealTask(id, await adapter.openTask(id))
  }
  async function refresh() {
    const board = await adapter.getState()
    if (dead || saves.pending || state?.revision > board.revision) return
    state = board
    if (!state.lists.some((l) => l.id === listId) && listId !== S) listId = S
    render()
  }
  function statusText() {
    return connectionMessage || (saves.pending ? 'Saving…' : message)
  }
  function showStatus() {
    const status = app.querySelector('[role=status]')
    if (status && canWrite) status.textContent = statusText()
    activeForm?.update()
  }
  function save(action, original) {
    if (dead || !canWrite) return 'Unable to save.'
    if (connectionMessage) {
      message = 'Not saved. Please try again.'
      render(false)
      return message
    }
    const result = saves.enqueue(action, original)
    showStatus()
    return result
  }
  function finishSave(board, action, error, singleStar) {
    state = board
    message = error || (action.type === 'move-task' && action.target && options.sort
      ? 'Manual order saved. Select Manual order to see the change.'
      : 'Saved.')
    if (singleStar && !r2 && tab === 'tasks' && listId !== S) {
      const cached = rows.get(action.id)
      if (cached?.element.isConnected) {
        stars = new Set(state.stars)
        updateStar(cached.element.querySelector('.star'), current(action.id))
        showStatus()
        return
      }
    }
    if (!error && action.type === 'add-task' && !action.parentId) {
      listId = action.listId
      openExpanded = true
    }
    if (!error && (action.type === 'new-list' || action.type === 'rename-list')) {
      listId = action.id
      doneOpen = false
      openExpanded = true
    }
    if (listId !== S && !state.lists.some(list => list.id === listId)) listId = S
    render()
  }
  const current = (id) => state.tasks.find((t) => t.id === id)
  const showTask = (t) => {
    setTab('tasks')
    listId = t.listId
    focusId = t.id
    openExpanded = true
    doneOpen = isDone(t)
    wanted = ''
    render()
    root.querySelector('.highlight')?.scrollIntoView({ block: 'nearest' })
    root.querySelector('.highlight button:enabled')?.focus()
  }
  function form(heading, body, actionFor, { editor, original, after, removal = false, panel } = {}) {
    const d = cls('dialog', 'overlay'),
      f = cls('form', 'form-grid')
    f.setAttribute('aria-label', heading)
    const err = cls('p', 'status'),
      saveB = button('Save')
    saveB.type = 'submit'
    const cancel = button('Cancel', () => d.close())
    err.setAttribute('role', 'alert')
    if (removal) {
      cancel.autofocus = true
      body[0].id = 'removal-description'
      d.setAttribute('aria-describedby', body[0].id)
    }
    if (panel) {
      layoutPanel(d, f, heading, panel, body, saveB, cancel, err)
    } else if (editor) {
      layoutTaskEditor({ dialog: d, form: f, heading, fields: body, save: saveB, cancel, error: err, ...editor })
    } else {
      f.append(node('h2', heading), ...body, append(cls('div', 'bar'), saveB, cancel), err)
    }
    d.append(f)
    let saving = false
    let failure = ''
    const draft = {
      update() {
        saveB.disabled = saving || !!connectionMessage
        err.textContent = connectionMessage || (saving ? 'Saving…' : failure)
      },
    }
    activeForm = draft
    draft.update()
    d.addEventListener('cancel', event => {
      if (saving) event.preventDefault()
    })
    d.addEventListener('close', () => {
      if (activeForm === draft) activeForm = null
    })
    f.addEventListener('submit', async (e) => {
      e.preventDefault()
      if (saving || connectionMessage || !canWrite) return
      const previousFocus = root.activeElement
      try {
        const removeHold = panel?.removable && e.submitter?.value === 'remove-hold'
        if (removeHold && !window.confirm('Remove this calendar hold?')) return
        const action = removeHold ? actionFor(true) : actionFor()
        if (!panel) reduce(state, action)
        saving = true
        d.inert = true
        failure = await save(action, original)
        if (dead || !d.open || failure) return
        d.close()
        after?.(action)
      } catch (e) {
        failure = e.message
      } finally {
        saving = false
        d.inert = false
        draft.update()
        if (failure && d.open && !d.contains(root.activeElement)) {
          const retry = previousFocus?.disabled ? cancel : previousFocus
          retry?.focus()
        }
      }
    })
    if (!canWrite) {
      for (const field of f.querySelectorAll('input,textarea,select')) field.disabled = true
      if (panel?.titleField) for (const preset of f.querySelectorAll('.r2-options button')) preset.disabled = true
      saveB.remove()
    }
    showBoardDialog(root, d, heading)
  }
  function taskForm(t = {}, parent, anchor) {
    const existing = !!t.id,
      defaults = {
        title: '',
        notes: '',
        scope: anchor?.scope ?? parent?.scope ?? 'work',
        due: null,
        priority: 'normal',
        repeat: 'none',
        schedule: tab === 'calendar' ? { date, start: null, duration: null } : null,
        listId: anchor?.listId ?? parent?.listId ?? (listId === S ? state.lists[0]?.id : listId),
      },
      v = { ...defaults, ...t }
    if (!v.listId) {
      message = 'Create a list before adding a task.'
      render()
      return
    }
    const title = field('input', 'text', v.title),
      notes = field('textarea', null, v.notes),
      lis = select(
        state.lists.map((l) => [l.id, l.name]),
        v.listId,
      ),
      section = select(
        bounds.map((k) => [k, scopeName(k)]),
        v.scope,
      ),
      due = field('input', 'date', v.due ?? ''),
      priority = select(
        PRIORITIES.map((k) => [k, k]),
        v.priority,
      ),
      repeat = select(
        REPEATS.map((k) => [k, k]),
        v.repeat,
      ),
      day = field('input', 'date', v.schedule?.date ?? ''),
      start = field(
        'input',
        'time',
        v.schedule?.start != null ? clock(v.schedule.start) : '',
      ),
      duration = field('input', 'number', String(v.schedule?.duration ?? 30))
    title.required = true
    title.maxLength = 160
    notes.maxLength = 5000
    duration.min = '1'
    duration.max = '1440'
    const missingDate = 'Choose a Calendar date for the start time.'
    function validateTime() {
      const timed = !!start.value
      day.setCustomValidity(timed && !day.value ? missingDate : '')
      duration.required = timed
    }
    day.addEventListener('input', validateTime)
    start.addEventListener('input', validateTime)
    validateTime()
    lis.disabled = existing || !!parent || !!anchor
    if (anchor || parent || v.parentId) section.disabled = true
    const fields = {
      title: label('Title', title),
      notes: label('Notes', notes),
      list: label('List', lis),
      section: label('Section', section),
      priority: label('Priority', priority),
      due: label('Due date', due),
      repeat: label('Repeat', repeat),
      day: label('Calendar date', day),
      start: label('Start time (leave blank for all day)', start),
      duration: label('Duration in minutes', duration),
    }
    const editor = canWrite && !parent
    const id = t.id ?? newId()
    form(
      !canWrite ? 'View task' : existing ? 'Edit Task' : parent && !anchor ? 'New subtask' : 'New Task',
      editor ? fields : Object.values(fields),
      () => {
        if (start.value && !day.value) throw Error(missingDate)
        const schedule = day.value
          ? {
              date: day.value,
              start: start.value ? minutes(start.value) : null,
              duration: start.value ? Number(duration.value) : null,
            }
          : null
        return {
          type: existing ? 'edit-task' : 'add-task',
          id,
          listId: lis.value,
          parentId: t.parentId ?? parent?.id ?? null,
          ...(anchor ? { afterId: anchor.id } : {}),
          title: title.value,
          notes: notes.value,
          scope: section.value,
          priority: priority.value,
          due: due.value || null,
          repeat: repeat.value,
          schedule,
        }
      },
      {
        editor: editor ? { existing } : null,
        original: existing ? t : null,
      },
    )
  }
  function listForm(l, thenCreateTask = false) {
    const n = field('input', 'text', l?.name ?? '')
    n.required = true
    n.maxLength = 70
    const id = l?.id ?? newId()
    form(l ? 'Rename list' : 'New list', [label('List name', n)],
      () => ({ type: l ? 'rename-list' : 'new-list', id, name: n.value }),
      { original: l, after: thenCreateTask ? () => taskForm() : null },
    )
  }
  function moveForm(t) {
    const l = select(
        state.lists.map((x) => [x.id, x.name]),
        t.listId,
      ),
      s = select(
        bounds.map((k) => [k, scopeName(k)]),
        t.scope,
      )
    l.disabled = !!t.parentId
    form(
      'Move task',
      [label('Destination list', l), label('Destination section', s)],
      () => ({ type: 'move-task', id: t.id, listId: l.value, scope: s.value }),
      { original: t },
    )
  }
  function removeForm(t) {
    form(
      'Remove task?',
      [node('p', 'This also hides any subtasks. The host retains the soft-deleted records.')],
      () => ({ type: 'remove-task', id: t.id }),
      { original: t, removal: true },
    )
  }
  let rows = new Map()
  const observers = []
  function disconnectRows() {
    for (const disconnect of observers) disconnect()
    observers.length = 0
  }
  let stars = new Set()
  let listNames = new Map()
  function viewTask(id) {
    const task = current(id)
    if (!canSee(state, task)) return
    showTaskView(root, {
      task,
      list: listNames.get(task.listId),
      section: scopeName(task.scope),
      starred: stars.has(id),
      edit: r2 && canWrite ? () => taskForm(task) : null,
      reminder: r2 && task.reminder ? reminderText(task.reminder, dayLabel, currentDay) : '',
      start: scheduleLabel(task.schedule),
      parent: task.parentId ? current(task.parentId)?.title : null,
      children: task.parentId ? [] : tasksIn(state, task.listId).filter(child => child.parentId === id),
    })
  }
  function updateStar(button, task) {
    const marked = saves.latest('set-star', task.id)?.star ?? stars.has(task.id)
    if (r2) button.replaceChildren(icon('star',17))
    else button.textContent = marked ? '★' : '☆'
    button.setAttribute('aria-pressed', String(marked))
    button.setAttribute('aria-label', (marked ? 'Unstar ' : 'Star ') + task.title)
  }
  function createRow(t, where, grips) {
    const r = cls(
      'div',
      'row' + (t.parentId ? ' child' : '') + (focusId === t.id ? ' highlight' : ''),
    )
    r.dataset.task = t.id
    const name = node('label'),
      box = field('input', 'checkbox')
    box.dataset.focusKey = 'complete-' + t.id
    box.checked = saves.latest('set-complete', t.id)?.done ?? isDone(t)
    box.setAttribute('aria-label', t.title)
    box.addEventListener('change', () => {
      save({ type: 'set-complete', id: t.id, done: box.checked })
    })
    const caption = cls('span', 'task-caption', t.title)
    const subtitle = where ? listNames.get(t.listId) : t.notes?.trim().split(/\r?\n/, 1)[0]
    if (subtitle) caption.append(node('small', subtitle))
    append(name, box, caption)
    const b = button('', () => {
      const marked = saves.latest('set-star', t.id)?.star ?? stars.has(t.id)
      save({ type: 'set-star', id: t.id, star: !marked })
    })
    updateStar(b, t)
    b.className = 'star'
    b.dataset.focusKey = 'star-' + t.id
    const priority = cls('span', 'card-priority', t.priority)
    priority.dataset.priority = t.priority
    const due = cls('span', 'due', dayLabel(t.due, currentDay))
    if (t.due) due.title = 'Due ' + t.due
    due.classList.toggle('today', t.due === currentDay)
    const schedule = cls('span', 'schedule', scheduleLabel(t.schedule))
    if (t.schedule) {
      schedule.title = t.schedule.date + ' · ' + schedule.textContent
      if (t.schedule.date !== t.due) schedule.append(node('small', dayLabel(t.schedule.date, currentDay)))
    } else schedule.classList.add('unscheduled')
    r.append(name, priority, due, schedule, b)
    if (!canWrite && !r2) {
      box.disabled = true
      b.disabled = true
      const viewButton = button('View', () => viewTask(t.id), 'View ' + t.title)
      viewButton.dataset.focusKey = 'view-' + t.id
      return append(r, viewButton)
    }
    if (canWrite && grips && !isDone(t))
      r.prepend(
        grip(
          root,
          'Move ' + t.title,
          () =>
            Array.from(
              root.querySelectorAll('[data-listid],[data-group],[data-task]'),
            ).filter((e) => e !== r),
          (dest, e) => {
            if (dest.dataset.listid) {
              const l = dest.dataset.listid
              if (l !== t.listId && !t.parentId)
                save({ type: 'move-task', id: t.id, listId: l })
              return
            }
            if (dest.dataset.group) {
              if (!t.parentId)
                save({
                  type: 'move-task',
                  id: t.id,
                  listId: t.listId,
                  scope: dest.dataset.group,
                })
              return
            }
            const target = current(dest.dataset.task)
            if (
              target &&
              target.id !== t.id &&
              target.parentId === t.parentId &&
              target.listId === t.listId &&
              !isDone(target)
            ) {
              const b = dest.getBoundingClientRect()
              save({
                type: 'move-task',
                id: t.id,
                listId: t.listId,
                scope: target.scope,
                target: target.id,
                before: e.clientY < b.top + b.height / 2,
              })
            }
          },
          (key) => {
            const peers = ordered(tasksIn(state, t.listId)).filter(
              (x) => !isDone(x) && x.parentId === t.parentId && x.scope === t.scope,
            )
            const prev = key === 'ArrowUp' || key === 'ArrowLeft'
            const target = saves.adjacent(peers, 'move-task', t.id, prev)
            if (target)
              save({
                type: 'move-task',
                id: t.id,
                listId: t.listId,
                scope: t.scope,
                target,
                before: prev,
              })
          },
        ),
      )
    if (r2) {
      const handle = r.querySelector('.grip')
      if (handle) handle.dataset.focusKey = 'move-' + t.id
      const actions = {
        insert: () => taskForm({}, t.parentId ? current(t.parentId) : null, t),
        subtask: () => taskForm({}, t),
        details: () => viewTask(t.id),
        move: () => moveForm(t),
        remove: () => removeForm(t),
        panel: kind => taskPanel(kind, t, today(timeZone), form),
        recurring: () => {
          const dest = state.lists.find(item => item.name.trim().toLowerCase() === 'recurring')
          if (dest && !t.parentId && dest.id !== t.listId)
            return save({type:'move-task',id:t.id,listId:dest.id}, t)
          taskPanel('repeat',t,today(timeZone),form)
        },
        send: (type, fields = {}) => save({ type, ...fields, id:t.id }, t),
      }
      return taskControls({r,t,box,name,b,caption,canWrite,actions,grid:view === 'grid',
        reminder:t.reminder && reminderText(t.reminder,dayLabel,currentDay)})
    }
    const tools = select(
      [
        ['', 'Actions'],
        ['view', 'View Task'],
        ['edit', 'Edit'],
        ...(!t.parentId ? [['sub', 'Add subtask']] : []),
        ['move', 'Move'],
        ['remove', 'Remove'],
      ],
      '',
    )
    if (grips && !isDone(t)) r.querySelector('.grip').dataset.focusKey = 'move-' + t.id
    tools.dataset.focusKey = 'actions-' + t.id
    tools.setAttribute('aria-label', 'Actions for ' + t.title)
    tools.addEventListener('change', () => {
      const a = tools.value
      tools.value = ''
      if (a === 'view') viewTask(t.id)
      if (a === 'edit') taskForm(t)
      if (a === 'sub') taskForm({}, t)
      if (a === 'move') moveForm(t)
      if (a === 'remove') removeForm(t)
    })
    return append(r, tools)
  }
  function tasksView(parent, focusedTask) {
    const previous = rows
    rows = new Map()
    stars = new Set(state.stars)
    listNames = new Map(state.lists.map((list) => [list.id, list.name]))
    function row(task, where, grips) {
      const key = JSON.stringify([task, where, grips, r2 && view, currentDay, where && listNames.get(task.listId)])
      const cached = previous.get(task.id)
      previous.delete(task.id)
      const element = cached?.key === key ? cached.element : createRow(task, where, grips)
      if (cached?.element === element) {
        element.classList.toggle('highlight', focusId === task.id)
        element.querySelector('input').checked = saves.latest('set-complete', task.id)?.done ?? isDone(task)
        updateStar(element.querySelector('.star'), task)
      }
      rows.set(task.id, { element, key })
      return element
    }
    function appendRows(target, tasks, where, grips) {
      if (view === 'grid' && tasks.length) {
        const cards = cls('div', 'task-grid')
        target.append(cards)
        target = cards
      }
      observers.push(appendRowGroups(
        target, tasks,
        (task) => row(task, where, grips),
        (id) => rows.delete(id),
        focusedTask ?? focusId,
      ))
    }
    const strip = cls('nav', 'list-strip')
    const tablist = cls('span', 'list-chip')
    tablist.setAttribute('aria-label', 'Task lists')
    tablist.setAttribute('role', 'tablist')
    const toList = (k) => {
      listId = k
      openExpanded = true
      focusId = null
      doneOpen = Boolean(options.statuses?.includes('Completed') || options.sort === 'status')
      render()
    }
    const s = button('Starred', () => toList(S), 'Starred')
    s.className = 'starred-tab'
    s.setAttribute('role', 'tab')
    s.setAttribute('aria-selected', String(listId === S))
    strip.append(append(tablist, s))
    for (const l of state.lists) {
      const chip = cls('div', 'list-chip')
      chip.dataset.listid = l.id
      const b = button(l.name, () => toList(l.id))
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-label', l.name)
      b.setAttribute('aria-selected', String(listId === l.id))
      const g = grip(
        root,
        'Reorder ' + l.name,
        () => Array.from(root.querySelectorAll('[data-listid]')).filter((x) => x !== chip),
        (dest, e) => {
          const r = dest.getBoundingClientRect()
          save({
            type: 'reorder-list',
            id: l.id,
            target: dest.dataset.listid,
            before: e.clientX < r.left + r.width / 2,
          })
        },
        (key) => {
          const prev = key === 'ArrowLeft' || key === 'ArrowUp'
          const target = saves.adjacent(state.lists, 'reorder-list', l.id, prev)
          if (target) save({ type: 'reorder-list', id: l.id, target, before: prev })
        },
      )
      g.dataset.focusKey = 'list-' + l.id
      g.tabIndex = listId === l.id ? 0 : -1
      append(chip, b, canWrite && g)
      strip.append(chip)
    }
    if (canWrite) {
      const add = button('+ New list', () => listForm())
      add.className = 'add-list'
      add.dataset.focusKey = 'add-list'
      strip.append(add)
    }
    const listPanel = node('div')
    setupListTabs(strip, tablist, listPanel)
    parent.append(strip, listPanel)
    parent = listPanel
    const starred = listId === S
    const l = state.lists.find((x) => x.id === listId)
    if (!starred && !l) return
    const entries = ordered(starred ? openStars(state) : tasksIn(state, l.id))
    const shown = entries.filter((t) => !isDone(t))
    const completed = entries.filter(isDone)
    if (r2) {
      const counts = new Map()
      for (const item of ordered(state.tasks)) {
        if (!isDone(item)) counts.set(item.listId, (counts.get(item.listId) ?? 0) + 1)
      }
      s.append(countBadge(ordered(openStars(state)).length))
      for (const chip of strip.querySelectorAll('[data-listid]'))
        chip.querySelector('[role=tab]').append(countBadge(counts.get(chip.dataset.listid) ?? 0))
    } else strip.querySelector('[aria-selected=true]').append(countBadge(shown.length))
    const heading = cls('div', 'section-heading')
    const toggle = button('Open tasks', () => {
      openExpanded = !openExpanded
      toggle.setAttribute('aria-expanded', String(openExpanded))
      content.hidden = !openExpanded
    })
    toggle.setAttribute('aria-expanded', String(openExpanded))
    toggle.dataset.focusKey = 'open-tasks'
    toggle.append(countBadge(shown.length))
    const choices = [['', 'List actions'], ['calendar', 'Calendar']]
    if (canWrite && l) {
      choices.push(['rename', 'Rename list'])
      if (isListEmpty(state, l.id)) choices.push(['remove', 'Remove empty list'])
    }
    const menu = select(choices, '')
    menu.dataset.focusKey = 'list-actions'
    menu.setAttribute('aria-label', 'List actions')
    menu.addEventListener('change', () => {
      const choice = menu.value
      menu.value = ''
      if (choice === 'calendar') setTab('calendar')
      if (choice === 'rename') listForm(l)
      if (choice === 'remove') {
        form('Remove empty list?', [node('p', l.name)], () => ({ type: 'remove-list', id: l.id }), { original: l, removal: true })
      }
    })
    const content = cls('div', 'open-content')
    content.hidden = !openExpanded
    parent.append(append(heading, append(node('h2'), toggle), menu), content)
    function columns() {
      return append(cls('div', 'task-columns'), ...['Task name', 'Priority', 'Due date', 'Schedule', ...(r2 ? ['Actions'] : [])]
        .map(text => node('span', text)))
    }
    if (shown.length && view === 'list') content.append(columns())
    if (!shown.length) {
      const filtered = options.priorities?.length || options.statuses?.length
      const empty = starred ? 'No open starred tasks.' : 'No open tasks.'
      if (r2 && !filtered && !completed.length) {
        const otherTasks = starred && visibleTasks(state).length > 0
        content.append(emptyPanel(
          otherTasks ? 'No open starred tasks' : 'No tasks yet',
          otherTasks ? 'Star a task in a list to see it here.' : 'Create a list to organize your tasks, or add your first task.',
        ))
      } else content.append(cls('p', 'muted', filtered ? 'No matching tasks.' : empty))
    }
    if (starred) {
      appendRows(content, shown, true, false)
      return
    }
    const openIds = new Set(shown.map((t) => t.id))
    const children = new Map()
    const roots = []
    for (const task of shown) {
      if (!openIds.has(task.parentId)) roots.push(task)
      else {
        if (!children.has(task.parentId)) children.set(task.parentId, [])
        children.get(task.parentId).push(task)
      }
    }
    for (const sc of bounds) {
      const group = cls('section', 'group')
      group.dataset.group = sc
      group.append(node('h3', scopeName(sc)))
      const ordered = []
      for (const task of roots) {
        if (task.scope === sc) ordered.push(task, ...(children.get(task.id) ?? []))
      }
      if (r2 && ordered.length && view === 'list') {
        const title = group.querySelector('h3')
        const toggle = button(scopeName(sc) + ' group (' + ordered.length + ')', () => {
          const expanded = toggle.getAttribute('aria-expanded') === 'true'
          toggle.setAttribute('aria-expanded', String(!expanded))
          group.classList.toggle('collapsed', expanded)
        })
        toggle.setAttribute('aria-expanded','true')
        title.replaceChildren(toggle)
      }
      appendRows(group, ordered, false, true)
      group.classList.toggle('empty', !ordered.length)
      content.append(group)
    }
    if (completed.length) {
      const ds = node('details')
      ds.open = doneOpen
      const summary = append(node('summary', 'Completed'), countBadge(completed.length))
      summary.dataset.focusKey = 'completed'
      ds.append(summary)
      function showCompleted() {
        if (view === 'list') ds.append(columns())
        appendRows(ds, completed, false, false)
      }
      if (doneOpen) showCompleted()
      ds.addEventListener('toggle', () => {
        if (!ds.isConnected) return
        doneOpen = ds.open
        if (ds.open && ds.childElementCount === 1) showCompleted()
      })
      parent.append(ds)
    }
  }
  function newHold(day, start) {
    calendarPanel({hold:true,title:'',schedule:{date:day,start,duration:60}},form,canWrite)
  }
  function currentSchedule(task) {
    if (task.hold) return saves.latest('save-hold', task.id)?.schedule ?? task.schedule
    return saves.latest('schedule', task.id)?.schedule ?? task.schedule
  }
  function scheduleMove(t, newDate, newStart) {
    const cur = currentSchedule(t)
    if (!cur || (cur.date === newDate && cur.start === newStart)) return
    if (!isTaskDate(newDate)) {
      message = taskDateMessage
      showStatus()
      return
    }
    if (t.hold) {
      if (newStart !== null) save({type:'save-hold',intent:'move',id:t.id,title:t.title,
        schedule:{date:newDate,start:newStart,duration:cur.duration}})
      return
    }
    const d = newStart === null ? null : (cur.duration ?? 30)
    save({
      type: 'schedule',
      id: t.id,
      schedule: { date: newDate, start: newStart, duration: d },
    })
  }
  const zone = zoneClock(timeZone)
  let clockTimer
  let scrollTop = 9 * 72
  let scrollLeft = 0

  function calendar(parent) {
    const first = new Date(date)
    const last = shiftDate(date, count - 1)
    currentDate.dateTime = date
    const range = r2 && count === 1 ? dayName(date,false,true) : calendarRange(date,last)
    currentDate.textContent = range + ' · ' + zone.long
    if (r2) {
      const compact = count === 1 ? dayName(date,true,true) : shortDate.format(new Date(date)) + ' – ' + shortDate.format(new Date(last))
      currentDate.replaceChildren(cls('span','wide-date',currentDate.textContent),cls('span','short-date',compact + ' · ' + zone.short))
    }
    dateBox.value = date
    previous.disabled = date === MIN_TASK_DATE
    next.disabled = date === MAX_TASK_DATE
    month.textContent = first.toLocaleDateString('en-GB', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    })
    day.setAttribute('aria-pressed', String(count === 1))
    three.setAttribute('aria-pressed', String(count === 3))
    const agendaView = view === 'list'
    calendarControls.hidden = !agendaView && !expanded
    month.setAttribute('aria-expanded', String(!calendarControls.hidden))
    const wrap = cls('div', 'calendar-scroll')
    const days = cls('div', agendaView ? 'days agenda' : 'schedule-grid')
    const scheduled = weekSegments(state, date, count)
    const events = ordered(scheduled, segment => segment.task.id)
    if (r2) {
      events.push(...holdSegments(state.holds, date, count))
      // Filters can hide scheduled tasks without freeing their time slots.
      if (!agendaView && !scheduled.length && !events.length) {
        parent.append(emptyPanel('Nothing scheduled', 'Choose a time below, schedule a task or place a hold.'))
      }
    }
    const head = cls('div', 'week-header')
    const allDay = cls('div', 'all-day')
    const timeline = cls('div', 'time-window')
    const hours = cls('div', 'hours')
    const marker = cls('div', 'now-line')
    const columns = new Map()
    const timed = []
    if (!agendaView) {
      days.style.setProperty('--days', count)
      days.classList.toggle('multi-day', count > 1)
      head.append(cls('div', 'axis', zone.short))
      allDay.append(cls('div', 'axis', 'All day'))
      for (let hour = 0; hour < 24; hour++) {
        hours.append(node('div', (hour % 12 || 12) + (hour < 12 ? ' AM' : ' PM')))
      }
      timeline.append(hours)
      days.append(head, allDay, timeline)
    }
    function event(seg) {
      const t = seg.task,
        x = cls('div', 'event')
      if (r2) {
        calendarCard(x,seg,agendaView,canWrite,async () => {
          try {
            if (await openTask(t.id)) return
          } catch { /* Stay on the authorized calendar when a record is unavailable. */ }
          message = 'Task unavailable.'
          showStatus()
        }, () => calendarPanel(t,form,canWrite))
      } else {
        x.dataset.event = t.id
        if (seg.continued) x.dataset.continued = 'true'
        const times = eventTimes(seg)
        const edit = button('', () => taskForm(t), (canWrite ? 'Edit' : 'View') + ' schedule for ' + t.title)
        edit.dataset.focusKey = (seg.continued ? 'continued-' : 'schedule-') + t.id
        edit.title = t.title + ' · ' + times
        edit.append(node('strong', t.title))
        if (seg.start !== null) edit.append(node('span', times))
        const note = t.notes?.trim().split(/\r?\n/, 1)[0]
        if (note && (agendaView || (seg.start !== null && seg.end - seg.start >= 80))) {
          edit.append(node('small', note))
        }
        x.dataset.priority = t.priority
        x.append(edit)
      }
      append(
        x,
        canWrite && !seg.continued
          ? grip(
              root,
              'Reschedule ' + t.title,
              () => Array.from(root.querySelectorAll(t.hold ? '[data-slot][data-date]:not([data-slot="all"])' : '[data-slot][data-date]')),
              (dest) => {
                scheduleMove(
                  t,
                  dest.dataset.date,
                  dest.dataset.slot === 'all' ? null : +dest.dataset.slot,
                )
              },
              (key) => {
                const cur = currentSchedule(t)
                if (key === 'ArrowLeft' || key === 'ArrowRight')
                  scheduleMove(
                    t,
                    shiftDate(cur.date, key === 'ArrowLeft' ? -1 : 1),
                    cur.start,
                  )
                else if (cur.start !== null) {
                  let n = cur.start + (key === 'ArrowUp' ? -30 : 30),
                    day = cur.date
                  if (n < 0) {
                    day = shiftDate(day, -1)
                    n += 1440
                  }
                  if (n >= 1440) {
                    day = shiftDate(day, 1)
                    n -= 1440
                  }
                  scheduleMove(t, day, n)
                }
              },
            )
          : null,
      )
      if (canWrite && !seg.continued) x.querySelector('.grip').dataset.focusKey = (t.hold ? 'reschedule-hold-' : 'reschedule-') + t.id
      return x
    }
    for (let i = 0; i < count; i++) {
      const d = shiftDate(date, i),
        col = cls('section', 'day')
      const weekday = new Date(d).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
      const entries = events.filter(segment => segment.date === d)
      if (agendaView) {
        const heading = node('h3', r2 ? dayName(d) : weekday + ', ' + calendarRange(d, d))
        if (r2 && d === today(timeZone)) heading.append(cls('span','today-tag','Today'))
        col.append(heading)
        if (!options.sort) entries.sort((a, b) => (a.start ?? -1) - (b.start ?? -1))
        if (!entries.length) col.append(cls('p', 'muted', r2 ? 'No scheduled tasks or holds.' : 'No scheduled tasks.'))
        for (const segment of entries) {
          const row = cls('div', 'slot')
          row.dataset.date = d
          row.dataset.slot = segment.start === null ? 'all' : String(segment.start)
          if (r2) row.append(cls('span','slot-range',rangeLabel(segment)))
          else if (segment.start === null) row.append(cls('span', 'tiny muted', 'All day'))
          row.append(event(segment))
          col.append(row)
        }
        days.append(col)
        continue
      }
      const weekdayLabel = append(node('span', weekday.slice(0, 3)), cls('span', 'weekday-end', weekday.slice(3)))
      const label = append(node('h3'), weekdayLabel, node('b', Number(d.slice(-2))))
      label.title = weekday
      const all = cls('div', 'all')
      all.dataset.date = d
      all.dataset.slot = 'all'
      head.append(label)
      allDay.append(all)
      timeline.append(col)
      columns.set(d, [label, all, col])
      for (let n = 0; n < 1440; n += 30) {
        const slot = cls('div', 'slot')
        slot.dataset.date = d
        slot.dataset.slot = String(n)
        col.append(slot)
      }
      if (r2 && canWrite && isTaskDate(d)) enableHoldSlots(col,d,entries,newHold)
      const positions = positionEvents(entries)
      for (const segment of entries) {
        const card = event(segment)
        if (segment.start === null) {
          all.append(card)
          continue
        }
        const { lane, lanes } = positions.get(segment)
        timed.push({ ...segment, card, lane, lanes })
        const duration = segment.end - segment.start
        card.style.top = Math.min(segment.start * 1.2, 1692) + 3 + 'px'
        card.style.height = Math.max(30, duration * 1.2 - 6) + 'px'
        const inset = lanes === 1 ? 'var(--event-inset, 9px)' : '3px'
        card.style.left = 'var(--stack-left, calc(' + 100 * lane / lanes + '% + ' + inset + '))'
        card.style.width = 'var(--stack-width, calc(' + 100 / lanes + '% - 2 * ' + inset + '))'
        card.classList.toggle('compact', duration < 50)
        col.append(card)
      }
    }
    append(parent, append(wrap, days))
    clearInterval(clockTimer)
    if (!agendaView) {
      let scale
      const nowTime = cls('span','now-time')
      if (r2 && count === 1) hours.append(nowTime)
      function placeMarker(minute) {
        marker.style.top = (scale?.offsets[minute] ?? minute * 1.2) + 'px'
        if (r2 && count === 1) {
          nowTime.style.setProperty('--now-position', marker.style.top)
          nowTime.textContent = timeLabel(minute)
        }
      }
      const tick = () => {
        const now = today(timeZone)
        marker.remove()
        nowTime.hidden = date !== now
        for (const [key, cells] of columns) {
          for (const cell of cells) cell.classList.toggle('current', key === now)
          if (key === now) {
            const minute = zone.minute()
            placeMarker(minute)
            cells[2].append(marker)
          }
        }
      }
      tick()
      if (timed.length) {
        observers.push(fitTimedEvents(timeline, timed, nextScale => {
          scale = nextScale
          placeMarker(zone.minute())
          timeline.scrollTop = scale.toPixels(scrollTop)
        }))
      }
      clockTimer = setInterval(tick, 60000)
      const restore = () => {
        if (!timeline.isConnected) return
        if (!scale) timeline.scrollTop = scrollTop
        wrap.scrollLeft = scrollLeft
      }
      if (css.sheet) restore()
      else css.addEventListener('load', restore, { once: true })
      timeline.onscroll = () => {
        if (!timeline.isConnected) return
        const y = Math.max(0, timeline.scrollTop)
        scrollTop = scale ? scale.fromPixels(y) : y
      }
      wrap.onscroll = () => { if (wrap.isConnected) scrollLeft = wrap.scrollLeft }
    }
  }
  const bar = cls('div', 'bar'),
    q = field('input', 'search', wanted),
    res = cls('ul', 'results')
  setupSearch(q, res)
  q.placeholder = 'Search tasks'
  q.setAttribute('aria-label', 'Search tasks')
  const currentDate = node('time')
  const startTask = () => state.lists.length ? taskForm() : listForm(null, true)
  const startHold = () => newHold(date, 540)

  function emptyPanel(title, hint) {
    const calendar = tab === 'calendar'
    const copy = append(node('div'), node(calendar ? 'h2' : 'h3', title))
    const panel = append(cls('div', 'r2-empty'), copy)
    if (!canWrite) return panel
    copy.append(cls('p', 'muted', hint))
    const create = button('New Task', startTask, calendar ? 'New Task in Calendar' : 'New Task in empty list')
    create.dataset.focusKey = 'empty-task'
    create.prepend(icon('plus', 17))
    const secondary = calendar
      ? button('Hold', startHold, 'Hold from empty calendar')
      : button('New list', () => listForm(), 'New list from Tasks')
    secondary.dataset.focusKey = calendar ? 'empty-hold' : 'empty-list'
    secondary.prepend(icon(calendar ? 'plus' : 'listPlus', 17))
    panel.append(append(cls('div', 'empty-actions'), create, secondary))
    return panel
  }

  const newTask = button('New Task', startTask, 'New Task')
  newTask.prepend(icon('plus', 17))
  const addHold = button('Hold', startHold, 'Hold')
  addHold.className = 'new-hold'
  addHold.prepend(icon('plus',17))
  const heading = node('h1')
  const titleBar = append(cls('div', 'task-title'), append(node('div'), heading, currentDate), canWrite && newTask)
  const panel = cls('div', 'task-panel')
  const viewSlot = node('div')
  const calendarControls = cls('div', 'bar calendar-controls')
  calendarControls.id = 'calendar-controls'
  const dateBox = field('input', 'date', date)
  dateBox.setAttribute('aria-label', 'Calendar date')
  let expanded = false
  function navigate(next) {
    if (!isTaskDate(next)) return
    if (message === taskDateMessage) message = ''
    date = next
    scrollLeft = 0
    render(false)
  }
  dateBox.onchange = () => {
    navigate(dateBox.value)
  }
  // A native date control can emit partially typed years before editing ends.
  dateBox.onblur = () => {
    if (isTaskDate(dateBox.value)) return
    if (dateBox.value || dateBox.validity.badInput) {
      message = taskDateMessage
      showStatus()
    }
    dateBox.value = date
  }
  const month = button('', () => {
    expanded = calendarControls.hidden
    calendarControls.hidden = !expanded
    month.setAttribute('aria-expanded', String(expanded))
  })
  month.className = 'month'
  month.setAttribute('aria-controls', calendarControls.id)
  calendarControls.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Escape' || calendarControls.querySelector(':popover-open')) return
    event.preventDefault()
    expanded = false
    calendarControls.hidden = true
    month.setAttribute('aria-expanded', 'false')
    month.focus()
  })
  month.title = 'Choose date, search, filter or sort tasks'
  const previous = button('‹', () => {
    const target = shiftDate(date, -count)
    navigate(target < MIN_TASK_DATE ? MIN_TASK_DATE : target)
  }, 'Previous')
  const next = button('›', () => {
    const target = shiftDate(date, count)
    navigate(target > MAX_TASK_DATE ? MAX_TASK_DATE : target)
  }, 'Next')
  const goToday = button('Today', () => {
    scrollTop = 9 * 72
    navigate(today(timeZone))
  })
  const day = button('Day', () => { count = 1; navigate(date) })
  const three = button('3-day', () => { count = 3; navigate(date) })
  const period = append(cls('div', 'period'), day, three)
  const goNow = button('Now', () => {
    const timeline = app.querySelector('.time-window')
    scrollTop = Math.max(0, zone.minute()*1.2 - (timeline?.clientHeight ?? 360)/2)
    navigate(today(timeZone))
  })
  const reload = button('', async () => {
    if (saves.pending) return
    reload.disabled = true
    try {
      message = ''
      await refresh()
    } catch {
      message = 'Unable to refresh. Showing the current board.'
      showStatus()
    } finally {
      reload.disabled = false
    }
  },'Refresh')
  reload.className = 'reload'
  reload.append(icon('refresh',17),node('span','Refresh'))
  let currentDay
  function displayTab() {
    const tasks = tab === 'tasks'
    clearInterval(clockTimer)
    container.setAttribute('data-task-view', '')
    shell.classList.add('tasks-page')
    shell.classList.toggle('r2-tasks',tasks && r2)
    shell.classList.toggle('calendar-page', !tasks)
    shell.classList.toggle('r2-calendar', !tasks && r2)
    if (!tasks && r2 && canWrite) newTask.before(addHold)
    else addHold.remove()
    heading.textContent = tasks ? 'Tasks' : 'Calendar'
    const search = append(cls('div', 'search-field'), q)
    if (tasks) {
      bar.replaceChildren(search, toolbar)
      panel.replaceChildren(bar, res, app)
    } else {
      const toTasks = button('Tasks', () => setTab('tasks'))
      if (r2) {
        toTasks.prepend(icon('details',16))
        bar.replaceChildren(append(cls('div','date-actions'),goToday,goNow,reload,previous,next),month,period,viewSlot)
      } else bar.replaceChildren(goToday, previous, next, month, period, viewSlot)
      calendarControls.replaceChildren(dateBox, search, toolbar, toTasks)
      panel.replaceChildren(bar, calendarControls, res, app)
    }
    shell.replaceChildren(titleBar, panel)
  }
  let request = 0
  async function find() {
    const version = ++request
    wanted = q.value
    res.replaceChildren()
    if (!wanted.trim()) return
    let result
    try {
      result = await adapter.search(wanted, options)
    } catch {
      if (version === request) res.replaceChildren(node('li', 'Search unavailable.'))
      return
    }
    if (dead || !res.isConnected || version !== request) return
    if (!result.length) res.append(node('li', 'No matching tasks.'))
    for (const t of result) {
      const l = { name: t.listName }
      res.append(
        append(
          node('li'),
          button(
            t.title + ' · ' + (l?.name ?? 'List') + (isDone(t) ? ' · Completed' : ''),
            () =>
              openTask(t.id).catch(() => {
                const restoreSearch = res.contains(root.activeElement)
                message = 'Task unavailable.'
                wanted = ''
                render()
                if (restoreSearch) q.focus()
              }),
          ),
        ),
      )
    }
  }
  let delay
  q.addEventListener('input', () => {
    request++
    clearTimeout(delay)
    wanted = q.value
    res.replaceChildren()
    delay = setTimeout(() => {
      if (q.isConnected) find()
    }, 160)
  })

  let projectionVersion = 0
  let options = {}
  let view = tab === 'calendar' ? 'grid' : 'list'
  let ranks
  let rankedBoard

  function setOrder(ids) {
    rankedBoard = state
    ranks = new Map(ids.map((id, index) => [id, index]))
  }

  function ordered(items, id = (task) => task.id) {
    if (!options.sort && !options.statuses?.length && !options.priorities?.length)
      return items
    // An edit can replace the board. Reuse that authorized snapshot without another read.
    if (rankedBoard !== state) {
      setOrder(projectTasks(state.tasks, options).map((task) => task.id))
    }
    return items.filter((item) => ranks.has(id(item)))
      .sort((a, b) => ranks.get(id(a)) - ranks.get(id(b)))
  }

  function update(next, layout) {
    if (dead) return
    if (layout !== view) {
      view = layout
      render(false)
    }
    if (next === options) return
    const token = ++projectionVersion
    options = next
    rankedBoard = null
    if (options.statuses?.includes('Completed') || options.sort === 'status') doneOpen = true
    if (!options.sort && !options.statuses?.length && !options.priorities?.length) {
      if (ranks) {
        ranks = null
        render()
      }
      return
    }
    const board = state
    adapter.project(options, board.revision).then((result) => {
      if (dead || token !== projectionVersion) return
      if (board === state && !saves.pending) {
        if (result.board) state = result.board
        setOrder(result.ids)
      }
      render()
    }).catch(() => {
      if (dead || token !== projectionVersion) return
      message = 'Unable to refresh. Showing the current board.'
      render()
    })
  }

  function render(requery = true) {
    if (dead) return
    if (!shell.childElementCount || shell.classList.contains('calendar-page') !== (tab === 'calendar')) displayTab()
    if (tab === 'tasks') {
      currentDay = today(timeZone)
      currentDate.dateTime = currentDay
      currentDate.textContent = new Date().toLocaleDateString('en-GB', { dateStyle: 'full', timeZone })
    }
    const focused = root.activeElement
    const restoreFocus = app.contains(focused)
    const focusedTask = focused?.closest('[data-task]')?.dataset.task
    disconnectRows()
    if (r2) app.querySelector('.r2-menu:popover-open')?.hidePopover()
    app.replaceChildren()
    if (requery) {
      q.value = wanted
      clearTimeout(delay)
      find()
    }
    const status = cls('div', 'status', statusText())
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    app.append(status)
    if (tab === 'calendar') {
      rows.clear()
      calendar(app)
    } else tasksView(app, focusedTask)
    if (restoreFocus) restoreBoardFocus(root, focused)
    if (!canWrite) status.textContent = 'Read only'
  }
  if (initialTaskId) {
    const board = initialBoard ?? await adapter.openTask(initialTaskId)
    if (!revealTask(initialTaskId, board)) throw Error('Task unavailable.')
  } else {
    await refresh()
  }
  onTools?.({ tab, element: toolbar, viewSlot: tab === 'calendar' ? viewSlot : null, update })
  // Changing routes destroys this instance, including its queue and abort signal.
  const currentHash = window.location.hash
  function navigateAfterSave(event) {
    if (!saves.pending) return
    const destination = event.detail?.hash ?? window.location.hash
    if (destination === currentHash) return
    event.preventDefault()
    if (window.location.hash !== currentHash) window.history.replaceState(null, '', currentHash)
    saves.afterSave(() => { window.location.hash = destination })
  }
  function warnOnUnload(event) {
    if (!saves.pending) return
    event.preventDefault()
    event.returnValue = true
  }
  window.addEventListener('itech:navigate', navigateAfterSave)
  window.addEventListener('beforeunload', warnOnUnload)
  return {
    refresh,
    openTask,
    setTab,
    setConnectionMessage(text) {
      if (dead) return
      connectionMessage = text
      showStatus()
    },
    destroy() {
      if (r2) app.querySelector('.r2-menu:popover-open')?.hidePopover()
      dead = true
      saves.clear()
      window.removeEventListener('itech:navigate', navigateAfterSave)
      window.removeEventListener('beforeunload', warnOnUnload)
      clearInterval(clockTimer)
      clearTimeout(delay)
      disconnectRows()
      rows.clear()
      root.replaceChildren()
      container.hidden = true
    },
  }
}
