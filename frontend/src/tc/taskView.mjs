import { showBoardDialog } from './keyboard.mjs'
import { isDone } from '../../../shared/tc/model.mjs'
import { element, icon } from './taskElements.mjs'

// Task dates are calendar days, independent of the browser's local offset.
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const dateText = date => date ? dateFormat.format(new Date(date)) : '—'
const capitalise = value => value[0].toUpperCase() + value.slice(1)
const statusText = task => isDone(task) ? 'Completed' : 'Open'

function field(name, value) {
  return element('div', '', element('dt', '', name), element('dd', '', value || '—'))
}

function summary(task) {
  const due = element('time', '', icon('calendar'), task.due ? 'Due ' + dateText(task.due) : 'No due date')
  if (task.due) due.dateTime = task.due
  const priority = element('span', 'ticket-priority', capitalise(task.priority))
  priority.dataset.priority = priority.textContent
  const status = element('span', 'history-status', statusText(task))
  status.dataset.status = status.textContent
  const chevron = icon('chevron')
  chevron.classList.add('history-chevron')
  return element('summary', '',
    element('div', 'job-heading', element('strong', '', icon('details'), 'Task details'), due),
    element('div', 'job-badges', priority, status),
    chevron,
  )
}

export function showTaskView(root, { task, list, section, starred, start, parent, children, edit, reminder }) {
  const close = element('button', '', icon('close', 30))
  close.type = 'button'
  close.setAttribute('aria-label', 'Close')
  const header = element('div', 'history-header', element('h2', '', icon('history'), 'View Task'), close)
  const person = element('div', 'history-person',
    element('span', 'customer-initials', icon('details', 32)),
    element('h2', '', task.title),
  )
  const info = element('div', 'history-info',
    element('dl', '', field('List', list), field('Section', section),
      field('Repeat', capitalise(task.repeat)), field('Starred', starred ? 'Yes' : 'No')),
  )
  if (parent) info.append(element('dl', 'full-row', field('Parent task', parent)))
  const schedule = task.schedule
  info.append(element('h3', '', icon('calendar'), 'Schedule'))
  if (schedule) {
    const duration = schedule.duration
    const timing = element('dl', '',
      field('Calendar date', dateText(schedule.date)),
      field(duration == null ? 'Time' : 'Start time', start),
    )
    if (duration != null) timing.append(field('Duration', duration + (duration === 1 ? ' minute' : ' minutes')))
    info.append(timing)
  } else {
    info.append(element('p', '', 'Not scheduled'))
  }
  if (reminder) info.append(element('dl', 'full-row', field('Reminder', reminder)))
  if (edit) {
    const action = element('button', 'r2-edit', icon('edit', 16), 'Edit Task')
    action.type = 'button'
    action.onclick = () => { dialog.close(); edit() }
    header.insertBefore(action, close)
  }
  if (task.notes) info.append(element('h3', '', icon('notes'), 'Notes'), element('p', '', task.notes))
  if (children.length) {
    const items = element('ul', 'subtasks')
    for (const child of children) {
      items.append(element('li', '', element('span', '', child.title), element('strong', '', statusText(child))))
    }
    info.append(element('h3', '', icon('details'), 'Subtasks'), items)
  }
  const details = element('details', '', summary(task), info)
  details.open = true
  const body = element('div', 'history-list', element('div', 'history-toolbar', person), details)
  const dialog = element('dialog', 'ticket-history task-view', header, body)
  person.querySelector('h2').id = 'view-task-title'
  dialog.setAttribute('aria-describedby', 'view-task-title')
  close.onclick = () => dialog.close()
  showBoardDialog(root, dialog, 'View Task')
}
