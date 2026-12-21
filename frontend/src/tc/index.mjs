import {
  S,
  reduce,
  openStars,
  tasksIn,
  weekSegments,
  today,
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
import { appendRowGroups } from './rowGroups.mjs'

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
  if (value !== undefined) e.value = value
  return e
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
const elem = (root, p, x, y) =>
  root.elementFromPoint?.(x, y) ?? document.elementFromPoint(x, y)
function grip(root, name, getTargets, onDrop, onKey) {
  const g = button('⠿', null, name + '; use arrow keys to move')
  g.className = 'grip'
  g.title = 'Press and hold on touch, or use arrow keys'
  let active = null,
    timer = null,
    chosen = null
  const find = (e) => {
    const hit = elem(root, g, e.clientX, e.clientY)
    if (!hit) return null
    return getTargets()
      .filter((x) => x === hit || x.contains(hit))
      .reduce((best, x) => (!best || best.contains(x) ? x : best), null)
  }
  const clean = () => {
    clearTimeout(timer)
    if (chosen) chosen.classList.remove('target')
    g.classList.remove('dragging')
    active = null
    chosen = null
  }
  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || active) return
    active = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ready: e.pointerType === 'mouse',
      moved: false,
    }
    g.setPointerCapture(e.pointerId)
    if (!active.ready)
      timer = setTimeout(() => {
        if (active) {
          active.ready = true
          g.classList.add('dragging')
        }
      }, 420)
  })
  g.addEventListener('pointermove', (e) => {
    if (active?.id !== e.pointerId) return
    const distance = Math.hypot(e.clientX - active.x, e.clientY - active.y)
    if (!active.ready) {
      if (distance > 9) clean()
      return
    }
    if (distance < 5 && !active.moved) return
    active.moved = true
    g.classList.add('dragging')
    const x = find(e)
    if (chosen !== x) {
      chosen?.classList.remove('target')
      chosen = x
      chosen?.classList.add('target')
    }
  })
  g.addEventListener('pointerup', (e) => {
    if (active?.id !== e.pointerId) return
    const target = active.ready && active.moved ? find(e) : null
    clean()
    if (target) onDrop(target, e)
  })
  g.addEventListener('pointercancel', clean)
  g.addEventListener('lostpointercapture', clean)
  g.addEventListener('keydown', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      onKey?.(e.key)
    }
    if (e.key === 'Escape') clean()
  })
  return g
}
export async function mountTasksCalendar(
  container,
  {
    enabled = false,
    canWrite = false,
    adapter,
    initialTab,
    initialTaskId,
    initialBoard,
    onTools,
    onTab,
    timeZone = 'Etc/UTC',
    title = 'Tasks & Calendar',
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
    app = node('div')
  css.rel = 'stylesheet'
  css.href = stylesheet
  root.append(css, shell)
  let state,
    tab = initialTab === 'calendar' ? 'calendar' : 'tasks',
    listId = S,
    focusId = null,
    wanted = '',
    date = today(timeZone),
    count = 1,
    doneOpen = false,
    busy = false,
    dead = false,
    message = ''
  const bounds = ['work', 'personal']
  const scopeName = (k) => scopeLabels[bounds.indexOf(k)] ?? k
  function setTab(next) {
    if (next !== tab) {
      tab = next
      onTab(next)
      render()
    }
  }
  function revealTask(id, board) {
    if (dead) return false
    const task = board.tasks.find((item) => item.id === id)
    if (!task || !canSee(board, task)) return false
    state = board
    if (tab === 'calendar') onTab('tasks/' + id, board)
    else showTask(task)
    return true
  }
  async function openTask(id) {
    return revealTask(id, await adapter.openTask(id))
  }
  async function refresh() {
    state = await adapter.getState()
    if (!state.lists.some((l) => l.id === listId) && listId !== S) listId = S
    render()
  }
  async function save(action, after) {
    if (!canWrite || busy || dead) return
    busy = true
    try {
      state = await adapter.mutate({ expectedRevision: state.revision, action })
      message = action.type === 'move-task' && action.target && options.sort
        ? 'Manual order saved. Select Manual order to see the change.'
        : 'Saved.'
      after?.()
      if (action.type === 'set-star' && tab === 'tasks' && listId !== S) {
        const cached = rows.get(action.id)
        if (cached && cached.element.isConnected) {
          stars = new Set(state.stars)
          updateStar(cached.element.querySelector('.star'), current(action.id))
          app.querySelector('[role=status]').textContent = message
          return
        }
      }
      render()
    } catch (e) {
      message = e?.message ?? 'Unable to save.'
      if (e?.code === 'conflict') {
        try {
          state = await adapter.getState()
        } catch {}
      }
      render()
    } finally {
      busy = false
    }
  }
  const current = (id) => state.tasks.find((t) => t.id === id)
  const showTask = (t) => {
    setTab('tasks')
    listId = t.listId
    focusId = t.id
    doneOpen = isDone(t)
    wanted = ''
    render()
    root.querySelector('.highlight')?.scrollIntoView({ block: 'nearest' })
    root.querySelector('.highlight button')?.focus()
  }
  function form(heading, body, submit, extra) {
    const d = cls('dialog', 'overlay'),
      f = cls('form', 'form-grid')
    f.setAttribute('aria-label', heading)
    const err = cls('p', 'status'),
      saveB = button('Save')
    saveB.type = 'submit'
    append(
      f,
      node('h2', heading),
      ...body,
      append(
        cls('div', 'bar'),
        saveB,
        button('Cancel', () => d.close()),
        extra,
      ),
      err,
    )
    d.append(f)
    root.append(d)
    d.addEventListener('close', () => d.remove())
    f.addEventListener('submit', (e) => {
      e.preventDefault()
      try {
        submit(d)
      } catch (e) {
        err.textContent = e.message
      }
    })
    if (!canWrite) {
      for (const field of f.querySelectorAll('input,textarea,select')) field.disabled = true
      saveB.remove()
    }
    d.showModal()
  }
  function taskForm(t = {}, parent) {
    const existing = !!t.id,
      defaults = {
        title: '',
        notes: '',
        scope: parent?.scope ?? 'work',
        due: null,
        priority: 'normal',
        repeat: 'none',
        schedule: null,
        listId: parent?.listId ?? (listId === S ? state.lists[0]?.id : listId),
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
    lis.disabled = existing || !!parent
    if (parent || v.parentId) section.disabled = true
    form(
      !canWrite ? 'View task' : existing ? 'Edit task' : parent ? 'New subtask' : 'New task',
      [
        label('Title', title),
        label('Notes', notes),
        label('List', lis),
        label('Section', section),
        label('Priority', priority),
        label('Due date', due),
        label('Repeat', repeat),
        label('Calendar date', day),
        label('Start time (leave blank for all day)', start),
        label('Duration in minutes', duration),
      ],
      (d) => {
        const schedule = day.value
          ? {
              date: day.value,
              start: start.value ? minutes(start.value) : null,
              duration: start.value ? Number(duration.value) : null,
            }
          : null
        const a = {
          type: existing ? 'edit-task' : 'add-task',
          id: existing ? t.id : newId(),
          listId: lis.value,
          parentId: t.parentId ?? parent?.id ?? null,
          title: title.value,
          notes: notes.value,
          scope: section.value,
          priority: priority.value,
          due: due.value || null,
          repeat: repeat.value,
          schedule,
        }
        reduce(state, a)
        d.close()
        void save(a)
      },
    )
  }
  function listForm(l) {
    const n = field('input', 'text', l?.name ?? '')
    n.required = true
    n.maxLength = 70
    form(l ? 'Rename list' : 'New list', [label('List name', n)], (d) => {
      const id = l?.id ?? newId(),
        a = { type: l ? 'rename-list' : 'new-list', id, name: n.value }
      reduce(state, a)
      d.close()
      void save(a, () => {
        listId = id
        doneOpen = false
      })
    })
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
      (d) => {
        const a = { type: 'move-task', id: t.id, listId: l.value, scope: s.value }
        reduce(state, a)
        d.close()
        save(a)
      },
    )
  }
  function removeForm(t) {
    form(
      'Remove task?',
      [node('p', 'This also hides any subtasks. The host retains the soft-deleted records.')],
      (d) => {
        d.close()
        save({ type: 'remove-task', id: t.id })
      },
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
  function updateStar(button, task) {
    const marked = stars.has(task.id)
    button.textContent = marked ? '★' : '☆'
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
    box.checked = isDone(t)
    box.setAttribute('aria-label', t.title)
    box.addEventListener('change', () => {
      save({ type: 'set-complete', id: t.id, done: box.checked })
    })
    append(name, box, document.createTextNode(' ' + t.title))
    const b = button('', () => save({ type: 'set-star', id: t.id, star: !stars.has(t.id) }))
    updateStar(b, t)
    b.className = 'star'
    const scope = where
      ? cls('span', 'tiny muted', listNames.get(t.listId) ?? 'List')
      : t.due
        ? cls('span', 'tiny muted', 'Due ' + t.due)
        : null
    r.append(cls('span', 'card-priority tiny muted', t.priority))
    if (!canWrite) {
      box.disabled = true
      b.disabled = true
      return append(
        r,
        name,
        scope,
        b,
        button('View', () => taskForm(t)),
      )
    }
    if (grips && !isDone(t))
      r.append(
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
            const i = peers.findIndex((x) => x.id === t.id),
              prev = key === 'ArrowUp' || key === 'ArrowLeft',
              p = peers[i + (prev ? -1 : 1)]
            if (p)
              save({
                type: 'move-task',
                id: t.id,
                listId: t.listId,
                scope: t.scope,
                target: p.id,
                before: prev,
              })
          },
        ),
      )
    const tools = select(
      [
        ['', 'Actions'],
        ['edit', 'Edit'],
        ...(!t.parentId ? [['sub', 'Add subtask']] : []),
        ['move', 'Move'],
        ['remove', 'Remove'],
      ],
      '',
    )
    tools.setAttribute('aria-label', 'Actions for ' + t.title)
    tools.addEventListener('change', () => {
      const a = tools.value
      tools.value = ''
      if (a === 'edit') taskForm(t)
      if (a === 'sub') taskForm({}, t)
      if (a === 'move') moveForm(t)
      if (a === 'remove') removeForm(t)
    })
    return append(r, name, scope, b, tools)
  }
  function tasksView(parent, focusedTask) {
    const previous = rows
    rows = new Map()
    stars = new Set(state.stars)
    listNames = new Map(state.lists.map((list) => [list.id, list.name]))
    function row(task, where, grips) {
      const key = JSON.stringify([task, where, grips, where && listNames.get(task.listId)])
      const cached = previous.get(task.id)
      previous.delete(task.id)
      const element = cached?.key === key ? cached.element : createRow(task, where, grips)
      if (cached?.element === element) {
        element.classList.toggle('highlight', focusId === task.id)
        element.querySelector('input').checked = isDone(task)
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
    strip.setAttribute('aria-label', 'Task lists')
    strip.setAttribute('role', 'tablist')
    const toList = (k) => {
      listId = k
      focusId = null
      doneOpen = Boolean(options.statuses?.includes('Completed') || options.sort === 'status')
      render()
    }
    const s = button('S', () => toList(S), 'Starred')
    s.setAttribute('role', 'tab')
    s.setAttribute('aria-selected', String(listId === S))
    strip.append(s)
    for (const l of state.lists) {
      const chip = cls('div', 'list-chip')
      chip.dataset.listid = l.id
      const b = button(l.name, () => toList(l.id))
      b.setAttribute('role', 'tab')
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
          const i = state.lists.findIndex((x) => x.id === l.id),
            prev = key === 'ArrowLeft' || key === 'ArrowUp',
            n = state.lists[i + (prev ? -1 : 1)]
          if (n) save({ type: 'reorder-list', id: l.id, target: n.id, before: prev })
        },
      )
      append(chip, b, canWrite && g)
      strip.append(chip)
    }
    if (canWrite) strip.append(button('+ New list', () => listForm()))
    parent.append(strip)
    if (listId === S) {
      parent.append(node('h2', 'Starred'))
      const entries = ordered(openStars(state))
      if (!entries.length) parent.append(cls('p', 'muted', 'No open starred tasks.'))
      appendRows(parent, entries, true, false)
      return
    }
    const l = state.lists.find((x) => x.id === listId)
    if (!l) return
    if (!canWrite) parent.append(node('h2', l.name))
    else
      parent.append(
        append(
          cls('div', 'bar'),
          node('h2', l.name),
          button('+ Task', () => taskForm()),
          button('Rename list', () => listForm(l)),
          !state.tasks.some((t) => t.listId === l.id)
            ? button('Remove empty list', () =>
                form('Remove empty list?', [node('p', l.name)], (d) => {
                  d.close()
                  save({ type: 'remove-list', id: l.id }, () => {
                    listId = S
                  })
                }),
              )
            : null,
        ),
      )
    const entries = ordered(tasksIn(state, l.id)),
      shown = entries.filter((t) => !isDone(t)),
      completed = entries.filter(isDone)
    if (!entries.length && (options.priorities?.length || options.statuses?.length)) {
      parent.append(cls('p', 'muted', 'No matching tasks.'))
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
      appendRows(group, ordered, false, true)
      parent.append(group)
    }
    if (completed.length) {
      const ds = node('details')
      ds.open = doneOpen
      ds.append(node('summary', 'Completed (' + completed.length + ')'))
      if (doneOpen) appendRows(ds, completed, false, false)
      ds.addEventListener('toggle', () => {
        if (!ds.isConnected) return
        doneOpen = ds.open
        if (ds.open && ds.childElementCount === 1) appendRows(ds, completed, false, false)
      })
      parent.append(ds)
    }
  }
  function scheduleMove(t, newDate, newStart) {
    const cur = t.schedule
    if (!cur || (cur.date === newDate && cur.start === newStart)) return
    const d = newStart === null ? null : (cur.duration ?? 30)
    save({
      type: 'schedule',
      id: t.id,
      schedule: { date: newDate, start: newStart, duration: d },
    })
  }
  function calendar(parent) {
    const title = node('h2', 'Calendar'),
      dateBox = field('input', 'date', date)
    dateBox.setAttribute('aria-label', 'Calendar date')
    dateBox.addEventListener('change', () => {
      if (dateBox.value) {
        date = dateBox.value
        render()
      }
    })
    const set = (n) => {
      count = n
      render()
    }
    const day = button('Day', () => set(1)),
      three = button('3-day', () => set(3))
    day.setAttribute('aria-pressed', String(count === 1))
    three.setAttribute('aria-pressed', String(count === 3))
    parent.append(
      title,
      append(
        cls('div', 'bar'),
        button('Previous', () => {
          date = shiftDate(date, -count)
          render()
        }),
        button('Today', () => {
          date = today(timeZone)
          render()
        }),
        button('Next', () => {
          date = shiftDate(date, count)
          render()
        }),
        dateBox,
        day,
        three,
        cls('small', 'muted', timeZone),
      ),
    )
    const wrap = cls('div', 'calendar-scroll'),
      days = cls('div', 'days' + (count === 3 ? ' three' : '')),
      events = ordered(weekSegments(state, date, count), (segment) => segment.task.id)
    if (view === 'list') days.className = 'days agenda'
    const slots = new Map()
    for (const segment of events) {
      const start = segment.start === null ? 'all' : Math.floor(segment.start / 30) * 30
      const key = segment.date + '/' + start
      if (!slots.has(key)) slots.set(key, [])
      slots.get(key).push(segment)
    }
    function event(seg) {
      const t = seg.task,
        x = cls('div', 'event')
      x.dataset.event = t.id
      if (seg.continued) x.dataset.continued = 'true'
      const text =
        (seg.start === null
          ? ''
          : seg.continued
            ? 'Continues: '
            : clock(seg.start) + '–' + (seg.end === 1440 ? '24:00' : clock(seg.end)) + ' ') +
        t.title
      append(
        x,
        button(
          text,
          () => taskForm(t),
          (canWrite ? 'Edit' : 'View') + ' schedule for ' + t.title,
        ),
        canWrite && !seg.continued
          ? grip(
              root,
              'Reschedule ' + t.title,
              () => Array.from(root.querySelectorAll('[data-slot][data-date]')),
              (dest) => {
                scheduleMove(
                  t,
                  dest.dataset.date,
                  dest.dataset.slot === 'all' ? null : +dest.dataset.slot,
                )
              },
              (key) => {
                const cur = t.schedule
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
      return x
    }
    for (let i = 0; i < count; i++) {
      const d = shiftDate(date, i),
        col = cls('section', 'day')
      col.append(node('h3', d))
      if (view === 'list') {
        const agenda = events.filter((segment) => segment.date === d)
        if (!options.sort) agenda.sort((a, b) => (a.start ?? -1) - (b.start ?? -1))
        if (!agenda.length) col.append(cls('p', 'muted', 'No scheduled tasks.'))
        for (const segment of agenda) {
          const row = cls('div', 'slot')
          row.dataset.date = d
          row.dataset.slot = segment.start === null ? 'all' : String(segment.start)
          if (segment.start === null) row.append(cls('span', 'tiny muted', 'All day'))
          row.append(event(segment))
          col.append(row)
        }
        days.append(col)
        continue
      }
      const all = cls('div', 'all')
      all.dataset.date = d
      all.dataset.slot = 'all'
      all.append(cls('span', 'tiny muted', 'All day'))
      for (const p of slots.get(d + '/all') ?? [])
        all.append(event(p))
      col.append(all)
      for (let n = 0; n < 1440; n += 30) {
        const slot = cls('div', 'slot')
        slot.dataset.date = d
        slot.dataset.slot = String(n)
        slot.append(cls('span', 'clock', clock(n)))
        for (const p of slots.get(d + '/' + n) ?? [])
          slot.append(event(p))
        col.append(slot)
      }
      days.append(col)
    }
    append(parent, append(wrap, days))
  }
  const bar = cls('div', 'bar'),
    q = field('input', 'search', wanted),
    res = cls('ul', 'results')
  q.placeholder = 'Search tasks'
  q.setAttribute('aria-label', 'Search tasks')
  const task = button('Tasks', () => setTab('tasks')),
    cal = button('Calendar', () => setTab('calendar'))
  bar.append(q, task, cal, toolbar)
  shell.append(node('h1', title), bar, res, app)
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
                message = 'Task unavailable.'
                wanted = ''
                render()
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
      if (board === state) {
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
    const focused = root.activeElement
    const focusedTask = focused?.closest('[data-task]')?.dataset.task
    disconnectRows()
    app.replaceChildren()
    task.setAttribute('aria-selected', String(tab === 'tasks'))
    cal.setAttribute('aria-selected', String(tab === 'calendar'))
    if (requery) {
      q.value = wanted
      clearTimeout(delay)
      find()
    }
    const status = cls('div', 'status', message)
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    app.append(status)
    if (tab === 'calendar') {
      rows.clear()
      calendar(app)
    } else tasksView(app, focusedTask)
    if (focusedTask && focused.isConnected) focused.focus({ preventScroll: true })
    if (!canWrite) status.textContent = 'Read only'
  }
  if (initialTaskId) {
    const board = initialBoard ?? await adapter.openTask(initialTaskId)
    if (!revealTask(initialTaskId, board)) throw Error('Task unavailable.')
  } else {
    await refresh()
  }
  onTools?.({ tab, element: toolbar, update })
  return {
    refresh,
    openTask,
    setTab,
    destroy() {
      dead = true
      clearTimeout(delay)
      disconnectRows()
      rows.clear()
      root.replaceChildren()
      container.hidden = true
    },
  }
}
