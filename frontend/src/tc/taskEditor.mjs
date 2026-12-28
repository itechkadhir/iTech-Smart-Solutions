import { element, icon } from './taskElements.mjs'

function section(title, symbol, ...fields) {
  const heading = element('h3', 'full', icon(symbol), title)
  return element('section', 'ticket-section', heading, ...fields)
}

// Reuse the original controls so their values, validation and submit handler stay intact.
export function layoutTaskEditor({ dialog, form, heading, fields, save, cancel, error, existing }) {
  dialog.className = 'new-ticket ticket-create task-editor'
  dialog.setAttribute('aria-label', heading)
  const close = element('button', 'task-close', icon('close', 20))
  close.type = 'button'
  close.setAttribute('aria-label', 'Close')
  close.onclick = () => dialog.close()
  dialog.append(element('div', 'ticket-heading',
    element('span', 'ticket-symbol', icon(existing ? 'edit' : 'add', 22)),
    element('h2', '', heading), close,
  ))

  const { title, list, section: scope, priority, due, notes, repeat, day, start, duration } = fields
  title.querySelector('input').autofocus = true
  for (const field of [priority, repeat]) {
    for (const option of field.querySelectorAll('option')) {
      option.textContent = option.value[0].toUpperCase() + option.value.slice(1)
    }
  }
  notes.className = 'full'
  const details = section('Task details', 'details', title, list, scope)
  const settings = section('Priority & notes', 'notes', priority, due, notes)
  const schedule = section('Schedule', 'calendar', repeat, day, start, duration)
  schedule.style.alignItems = 'end'
  const columns = element('div', 'task-columns', settings, schedule)
  const body = element('div', 'ticket-fields', details, columns)

  error.setAttribute('role', 'alert')
  save.className = 'primary'
  save.replaceChildren(icon('check', 17), existing ? 'Save changes' : 'Create task')
  form.className = 'task-editor-form'
  form.append(body, error, element('div', 'ticket-footer', cancel, save))
}
