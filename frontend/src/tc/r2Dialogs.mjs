import { timeLabel, dayName } from './calendarR2.mjs'
import {
  clock,
  minutes,
  newId,
  shiftDate,
  isTaskDate,
  REPEATS,
  MIN_TASK_DATE,
  MAX_TASK_DATE,
} from '../../../shared/tc/model.mjs'
import { element as el, icon } from './taskElements.mjs'

function input(type, value) {
  const field = el('input', '')
  field.type = type
  if (type === 'checkbox') field.checked = value
  else {
    field.required = true
    field.value = value
  }
  if (type === 'date') {
    field.min = MIN_TASK_DATE
    field.max = MAX_TASK_DATE
    field.autofocus = true
  }
  return field
}

const label = (name, field) => el('label', '', el('span', '', name), field)
const check = (name, field) => el('label', 'r2-check', field, name)

function scheduleFields(t, today, calendar = false) {
  const old = t.schedule
  const day = input('date', old?.date ?? today)
  const all = input('checkbox', old?.start === null)
  const start = input('time', clock(old?.start ?? 420))
  const end = input('time', '')
  const next = input('checkbox', false)
  const duration = input('number', old?.duration ?? 30)
  duration.min = 1
  duration.max = 1440
  const presets = el('div', 'r2-options')
  const hint = el('p', 'full schedule-hint')
  hint.setAttribute('aria-live', 'polite')
  function explain() {
    const overnight =
      next.checked &&
      !all.checked &&
      isTaskDate(day.value) &&
      end.value &&
      end.validity.valid &&
      start.value &&
      duration.value &&
      duration.validity.valid
    hint.textContent = overnight
      ? 'Ends ' + dayName(shiftDate(day.value, 1)) + ' at ' + timeLabel(minutes(end.value))
      : ''
    hint.hidden = !hint.textContent
  }
  day.oninput = explain
  function mark() {
    for (const b of presets.children)
      b.setAttribute('aria-pressed', String(!all.checked && b.value === duration.value))
  }
  function syncEnd() {
    end.setCustomValidity('')
    mark()
    if (!start.value || !duration.value || !duration.validity.valid) return explain()
    const total = minutes(start.value) + Number(duration.value)
    end.value = clock(total % 1440)
    next.checked = total >= 1440
    explain()
  }
  function syncDuration() {
    end.setCustomValidity('')
    if (!start.value || !end.value) return explain()
    const n = minutes(end.value) - minutes(start.value) + (next.checked ? 1440 : 0)
    if (n <= 0 || n > 1440) {
      end.setCustomValidity(
        'Choose an end after the start, within 24 hours. Check End on next day for overnight work.',
      )
      return explain()
    }
    duration.value = n
    explain()
    mark()
  }
  for (const n of [30, 60, 90, 120, 180, 240, 480]) {
    const b = el('button', '', n < 60 ? '30 min' : n / 60 + ' hr')
    b.type = 'button'
    b.value = n
    b.onclick = () => {
      duration.value = n
      syncEnd()
    }
    presets.append(b)
  }
  start.oninput = duration.oninput = syncEnd
  next.onchange = end.oninput = syncDuration
  all.onchange = () => {
    for (const field of [start, end, next, duration, ...presets.children])
      field.disabled = all.checked
    syncEnd()
  }
  all.onchange()
  return {
    title: 'Schedule date and time',
    symbol: 'calendar',
    save: 'Save schedule',
    fields: [
      label('Calendar date', day),
      ...(t.hold ? [] : [check('All day', all)]),
      label('Start time', start),
      label('End time', end),
      check('End on next day', next),
      label('Duration in minutes', duration),
      presets,
      ...(calendar ? [hint] : []),
      ...(t.hold ? [el('p', 'full schedule-hint', 'Reserves time without creating a task.')] : []),
    ],
    action: () => {
      const schedule = { date: day.value, start: null, duration: null }
      if (!all.checked) {
        schedule.start = minutes(start.value)
        schedule.duration = Number(duration.value)
        if (minutes(end.value) + (next.checked ? 1440 : 0) !== schedule.start + schedule.duration)
          throw Error('Check the end time and duration.')
      }
      return { type: 'schedule', intent: 'edit', id: t.id, schedule }
    },
  }
}
function reminderFields(t, today) {
  const day = input('date', t.reminder?.date ?? today)
  const time = input('time', clock(t.reminder?.minute ?? 540))
  return {
    title: 'Set reminder',
    symbol: 'bell',
    save: 'Save reminder',
    fields: [
      label('Date', day),
      label('Time', time),
      el('p', 'full', 'No notifications will be sent.'),
    ],
    action: () => ({
      type: 'set-reminder',
      id: t.id,
      date: day.value,
      minute: minutes(time.value),
    }),
  }
}
function repeatFields(t) {
  let repeat = t.repeat === 'none' ? 'weekly' : t.repeat
  const choices = el('div', 'r2-options')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', 'Repeat')
  for (const pattern of REPEATS) {
    const b = el('button', '', pattern[0].toUpperCase() + pattern.slice(1))
    b.type = 'button'
    b.setAttribute('aria-pressed', String(pattern === repeat))
    b.onclick = () => {
      repeat = pattern
      for (const option of choices.children)
        option.setAttribute('aria-pressed', String(option === b))
    }
    choices.append(b)
  }
  return {
    title: 'Move to recurring',
    symbol: 'repeat',
    save: 'Save repeat',
    fields: [el('strong', 'full', 'Repeat'), choices],
    action: () => {
      if (repeat !== 'none' && !t.due && !t.schedule)
        throw Error('Set a due date or schedule before repeating this task.')
      return { type: 'set-repeat', id: t.id, repeat }
    },
  }
}

export function calendarPanel(t, form, canWrite) {
  const panel = scheduleFields(t, t.schedule.date, true)
  if (!t.hold) {
    form(panel.title, panel.fields, panel.action, {
      original: t,
      panel: { ...panel, task: t.title },
    })
    return
  }
  const title = input('text', t.title)
  title.maxLength = 160
  title.autofocus = true
  panel.fields[0].className = 'hold-date'
  const id = t.id ?? newId()
  form(
    'Calendar hold',
    panel.fields,
    (remove) => {
      if (remove && t.id) return { type: 'remove-hold', id }
      if (!title.value.trim()) throw Error('Enter a title for the hold.')
      return {
        type: 'save-hold',
        id,
        title: title.value.trim(),
        schedule: panel.action().schedule,
        ...(t.id ? { intent: 'edit' } : {}),
      }
    },
    {
      original: t.id ? t : undefined,
      panel: {
        symbol: 'clock',
        titleField: label('Title', title),
        save: 'Save hold',
        removable: canWrite && !!t.id,
      },
    },
  )
}

export function taskPanel(kind, t, today, form) {
  const panel = { schedule: scheduleFields, reminder: reminderFields, repeat: repeatFields }[kind](
    t,
    today,
  )
  form(panel.title, panel.fields, panel.action, { original: t, panel: { ...panel, task: t.title } })
}

export function layoutPanel(dialog, form, heading, panel, fields, save, cancel, error) {
  dialog.className = 'new-ticket ticket-create task-editor r2-dialog'
  const close = el('button', 'task-close', icon('close', 20))
  close.type = 'button'
  close.setAttribute('aria-label', 'Close')
  close.onclick = () => dialog.close()
  dialog.append(
    el(
      'div',
      'ticket-heading',
      el('span', 'ticket-symbol', icon(panel.symbol, 22)),
      el('h2', '', heading),
      close,
    ),
  )
  const task = el('div', 'r2-subject full', el('strong', '', 'Task'), el('div', '', panel.task))
  const section = el('section', 'ticket-section', ...fields)
  const body = el('div', 'ticket-fields')
  if (panel.titleField) {
    panel.titleField.className = 'full'
    body.append(el('section', 'ticket-section', panel.titleField))
  } else if (panel.symbol === 'calendar') body.append(el('section', 'ticket-section', task))
  else section.prepend(task)
  body.append(section)
  save.className = 'primary'
  save.replaceChildren(icon('check', 17), panel.save)
  form.className = 'task-editor-form'
  const footer = el('div', 'ticket-footer', cancel, save)
  if (panel.removable) {
    // Save remains the default submit action when pressing Enter in a field.
    const remove = el('button', 'remove-hold', icon('trash', 16), 'Remove hold')
    remove.type = 'submit'
    remove.value = 'remove-hold'
    remove.formNoValidate = true
    footer.append(remove)
  }
  form.append(body, error, footer)
}
