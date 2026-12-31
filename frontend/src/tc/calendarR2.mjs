import { shiftDate } from '../../../shared/tc/model.mjs'
import { element as el, icon } from './taskElements.mjs'

export function timeLabel(minute) {
  const n = minute % 1440
  return (
    (Math.floor(n / 60) % 12 || 12) +
    ':' +
    String(n % 60).padStart(2, '0') +
    (n < 720 ? ' AM' : ' PM')
  )
}
export function rangeLabel({ start, end }) {
  return start === null ? 'All day' : timeLabel(start) + ' – ' + timeLabel(end)
}
export function dayName(date, compact = false, year = false) {
  const value = new Date(date)
  return (
    value.toLocaleDateString('en-GB', { weekday: compact ? 'short' : 'long', timeZone: 'UTC' }) +
    ', ' +
    value.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: compact ? 'short' : 'long',
      year: year ? 'numeric' : undefined,
      timeZone: 'UTC',
    })
  )
}

// Keep holds outside the Tasks projection, including when an ID matches a task.
// A continuation always points back to the one saved record.
export function holdSegments(holds, first, count) {
  const limit = shiftDate(first, count)
  const parts = []
  for (const hold of holds) {
    const { date, start, duration } = hold.schedule
    const end = start + duration
    const task = { ...hold, hold: true }
    if (date >= first && date < limit)
      parts.push({ task, date, start, end: Math.min(1440, end), continued: false })
    if (end > 1440) {
      const next = shiftDate(date, 1)
      if (next >= first && next < limit)
        parts.push({ task, date: next, start: 0, end: end - 1440, continued: true })
    }
  }
  return parts
}
export function calendarCard(card, segment, agenda, canWrite, open, edit) {
  const { task: t, continued } = segment
  const type = t.hold ? 'hold' : 'event'
  const key = type + '-' + (continued ? 'continued-' : '') + t.id
  const times = rangeLabel(segment)
  const label = t.hold ? (canWrite ? 'Edit hold ' : 'View hold ') : 'Open task '
  const main = el('button', 'calendar-link')
  main.type = 'button'
  main.title = t.title + ' · ' + times
  main.setAttribute('aria-label', label + t.title + ', ' + times)
  main.dataset.focusKey = 'open-' + key
  main.onclick = t.hold ? edit : open
  card.dataset[type] = t.id
  if (continued) card.dataset.continued = 'true'
  if (t.hold) main.append(icon('clock', 16), el('b', 'hold-tag', 'Hold'))
  else card.dataset.priority = t.priority
  const title = el('strong', '', t.title)
  main.append(title)
  if (agenda) title.append(icon('jump', 16))
  if (!agenda && segment.start !== null) main.append(el('span', 'event-hours', times))
  if (continued || t.schedule.start + t.schedule.duration > 1440)
    main.append(el('small', 'continuation', continued ? 'Continued' : 'Continues tomorrow'))
  card.append(main)
  if (!t.hold && canWrite) {
    const more = el('button', 'schedule-edit', icon('more', 18))
    more.type = 'button'
    more.title = 'Edit schedule for ' + t.title
    more.setAttribute('aria-label', more.title)
    more.dataset.focusKey = 'edit-' + key
    more.onclick = edit
    card.append(more)
  }
}

// One tab stop per column. Touch users tap a slot to reveal its add button.
export function enableHoldSlots(column, date, entries, add) {
  const slots = Array.from(column.querySelectorAll('.slot'))
  const control = el('button', 'add-hold', icon('plus', 16), el('span', '', 'Add hold'))
  control.type = 'button'
  const available = slots.map(
    (_, i) =>
      !entries.some(({ start, end }) => start !== null && start < (i + 1) * 30 && end > i * 30),
  )
  let selected = 0
  function show(i) {
    if (!available[i]) return
    const focused = control.matches(':focus')
    selected = i
    control.setAttribute('aria-label', 'Add hold ' + dayName(date) + ' at ' + timeLabel(i * 30))
    slots[i].append(control)
    if (focused) control.focus()
  }
  control.onclick = (e) => {
    e.stopPropagation()
    add(date, selected * 30)
  }
  control.onkeydown = (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const direction = e.key === 'ArrowUp' ? -1 : 1
    let i = selected + direction
    while (slots[i] && !available[i]) i += direction
    show(i)
  }
  column.onpointerover = (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || control.matches(':focus-visible')) return
    const slot = e.target.closest('.slot')
    if (slot && slot !== control.parentNode) show(Number(slot.dataset.slot) / 30)
  }
  column.onclick = (e) => {
    if (!e.target.matches('.slot')) return
    const i = Number(e.target.dataset.slot) / 30
    if (!available[i]) return
    show(i)
    control.focus({ preventScroll: true })
  }
  const first = available.indexOf(true, 18)
  show(first === -1 ? available.indexOf(true) : first)
}
