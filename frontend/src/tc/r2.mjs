import { element as el, icon } from './taskElements.mjs'
import { clock } from '../../../shared/tc/model.mjs'
export { taskPanel, layoutPanel } from './r2Dialogs.mjs'

export function reminderText(reminder, label, today) {
  const n = reminder.minute
  return (
    label(reminder.date, today) +
    ', ' +
    (Math.floor(n / 60) % 12 || 12) +
    ':' +
    clock(n).slice(3) +
    (n < 720 ? ' AM' : ' PM')
  )
}

function control(symbol, label, click) {
  const b = el('button', '', icon(symbol, 17))
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  b.onclick = click
  return b
}

function inlineTitle(title, task, send) {
  title.tabIndex = 0
  title.dataset.focusKey = 'title-' + task.id
  title.setAttribute('role', 'button')
  title.title = 'Double-click, double-tap or press Enter to edit title'
  function edit() {
    if (title.hidden) return
    const input = el('textarea', 'task-title-editor')
    input.rows = 1
    input.maxLength = 160
    input.value = task.title
    input.setAttribute('aria-label', 'Edit title')
    title.hidden = true
    title.after(input)
    input.focus()
    input.select()
    let finished = false
    function finish(commit, restore) {
      if (finished) return
      finished = true
      const value = input.value.trim()
      title.hidden = false
      input.remove()
      if (restore) title.focus()
      if (commit && value && value !== task.title) void send('rename-task', { title: value })
    }
    input.onkeydown = (e) => {
      if (e.isComposing) return
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        finish(e.key === 'Enter', true)
      }
    }
    input.onblur = () => finish(true, false)
  }
  title.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      edit()
    }
  }
  let down,
    last,
    touchUntil = 0
  function reset() {
    down = last = null
  }
  title.ondblclick = () => {
    if (performance.now() > touchUntil) edit()
  }
  title.onpointerdown = (e) => {
    if (e.pointerType !== 'touch' || !e.isPrimary) return reset()
    touchUntil = performance.now() + 800
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now() }
  }
  const distance = (a, b) => Math.hypot(a.x - b.clientX, a.y - b.clientY)
  title.onpointermove = (e) => {
    if (down?.id === e.pointerId && distance(down, e) > 10) reset()
  }
  title.onpointercancel = reset
  title.onpointerup = (e) => {
    if (down?.id !== e.pointerId) return
    const now = performance.now()
    if (now - down.time > 350 || distance(down, e) > 10) return reset()
    down = null
    if (last && now - last.time <= 350 && distance(last, e) <= 24) {
      reset()
      edit()
    } else last = { x: e.clientX, y: e.clientY, time: now }
  }
}

function actionMenu(trigger, task, actions) {
  const menu = el('div', 'r2-menu')
  menu.popover = 'auto'
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', 'Task actions')

  function add(symbol, label, run, disabled = false) {
    const item = control(symbol, label, () => {
      menu.hidePopover()
      trigger.focus({ preventScroll: true })
      run()
    })
    item.setAttribute('role', 'menuitem')
    item.tabIndex = -1
    item.append(label)
    item.disabled = disabled
    if (disabled) item.title = 'Move the parent to move its subtasks.'
    if (symbol === 'trash') item.className = 'remove'
    menu.append(item)
  }
  if (!task.parentId) add('plus', 'Add subtask', actions.subtask)
  add('calendar', 'Schedule date and time', () => actions.panel('schedule'))
  for (const [preset, name] of [
    ['tomorrow', 'Tomorrow'],
    ['day-after', 'Day after tomorrow'],
    ['week', 'Next week · Monday'],
  ])
    add('calendar', name + (preset === 'week' ? ' ' : ' · ') + '7:00 AM', () =>
      actions.send('quick-schedule', { preset }),
    )
  add('bell', 'Set reminder', () => actions.panel('reminder'))
  add('repeat', 'Move to recurring', actions.recurring)
  add('list', 'Move to list', actions.move, !!task.parentId)
  add('trash', 'Remove', actions.remove)
  if (task.reminder) add('mute', 'Clear reminder', () => actions.send('clear-reminder'))

  const items = [...menu.querySelectorAll('button:enabled')]
  function position() {
    const rect = trigger.getBoundingClientRect()
    const w = menu.offsetWidth
    const left = trigger.parentNode.getBoundingClientRect().left - w - 10
    const x = left >= 8 ? left : Math.max(8, Math.min(rect.right - w, innerWidth - w - 10))
    const above = rect.top - 14,
      below = innerHeight - rect.bottom - 14
    const up = below < menu.scrollHeight + 2 && above > below
    menu.style.maxHeight = (left >= 8 ? innerHeight - 20 : Math.max(64, up ? above : below)) + 'px'
    const h = menu.offsetHeight
    const y = left >= 8 ? rect.top : up ? rect.top - h - 4 : rect.bottom + 4
    menu.style.left = x + 'px'
    menu.style.top = Math.max(8, Math.min(y, innerHeight - h - 10)) + 'px'
  }
  function show(last = false) {
    menu.showPopover()
    position()
    items.at(last ? -1 : 0).focus({ preventScroll: true })
  }

  menu.onkeydown = (e) => {
    const i = items.indexOf(e.target)
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      menu.hidePopover()
      trigger.focus({ preventScroll: true })
      return
    }
    const index = {
      ArrowUp: (i + items.length - 1) % items.length,
      ArrowDown: (i + 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[e.key]
    if (index !== undefined) {
      e.preventDefault()
      items[index].focus()
    }
  }
  let listeners
  menu.onbeforetoggle = (e) => {
    listeners?.abort()
    const open = e.newState === 'open'
    trigger.setAttribute('aria-expanded', String(open))
    if (!open) return
    listeners = new AbortController()
    const options = { signal: listeners.signal, capture: true }
    const follow = (event) => {
      if (event.composedPath().includes(menu) || !menu.matches(':popover-open')) return
      const rect = trigger.getBoundingClientRect()
      if (!trigger.isConnected || rect.bottom <= 0 || rect.top >= innerHeight) menu.hidePopover()
      else position()
    }
    window.addEventListener('resize', follow, options)
    window.addEventListener('scroll', follow, options)
    menu.getRootNode().addEventListener('scroll', follow, options)
  }
  trigger.parentNode.append(menu)
  return (last) => (menu.matches(':popover-open') ? menu.hidePopover() : show(last))
}

export function taskControls({ r, t, box, name, b, caption, canWrite, actions, grid, reminder }) {
  const grip = r.querySelector('.grip')
  if (grip) grip.oncontextmenu = (e) => e.preventDefault()
  const title = el('span', 'r2-title', t.title)
  caption.firstChild.replaceWith(title)
  const main = el('div', 'r2-name', box, caption)
  name.replaceWith(main)
  const tools = el('div', 'r2-tools')
  const details = control('info', 'Details for ' + t.title, actions.details)
  details.dataset.focusKey = 'view-' + t.id
  if (canWrite) {
    inlineTitle(title, t, actions.send)
    const plus = control('plus', 'Add task below ' + t.title, actions.insert)
    plus.dataset.focusKey = 'below-' + t.id
    const more = control('more', 'Actions for ' + t.title)
    more.dataset.focusKey = 'actions-' + t.id
    // Only build the popup when needed, including in long lists.
    more.setAttribute('aria-haspopup', 'menu')
    more.setAttribute('aria-expanded', 'false')
    let toggle
    const open = (last) => {
      toggle ??= actionMenu(more, t, actions)
      toggle(last)
    }
    more.onclick = () => open(false)
    more.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        open(e.key === 'ArrowUp')
      }
    }
    tools.append(plus, more)
  } else {
    box.disabled = b.disabled = true
  }
  tools.append(b, details)
  r.append(tools)
  const note = reminder ? el('small', 'r2-reminder', icon('bell', 14), reminder) : null
  if (grid) {
    const due = r.querySelector('.due')
    const schedule = r.querySelector('.schedule')
    const meta = el('div', 'r2-meta', r.querySelector('.card-priority'))
    if (t.due && t.due !== t.schedule?.date) meta.append(el('span', '', 'Due ' + due.textContent))
    if (t.schedule) {
      const date =
        t.due === t.schedule.date ? due.textContent : schedule.querySelector('small').textContent
      meta.append(
        el('span', '', icon('calendar', 15), date + ', ' + schedule.firstChild.textContent),
      )
    }
    due.remove()
    schedule.remove()
    if (note) meta.append(note)
    r.append(meta)
  } else if (note) caption.append(note)
  return r
}
