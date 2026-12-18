import ChoicePicker from './ChoicePicker'
import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardList, ContactRound, Pencil, TicketPlus, X } from 'lucide-react'
import CustomerPicker from './CustomerPicker.jsx'
import './NewTicket.css'
import TicketDateTime from './TicketDateTime.jsx'

const requestTypes = [
  'Service request',
  'Product sales',
  'New project / Installation',
  'AMC',
]

function localTimestamp(now = new Date()) {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16).split('T')
}

export default function NewTicket({
  tickets,
  onSave,
  initialCustomer,
  editing,
  onClose,
}) {
  const dialog = useRef(null)
  const [priority, setPriority] = useState(editing?.priority ?? 'Normal')
  const [[initialDay, initialTime]] = useState(() => localTimestamp(editing?.date))
  const customer = editing ?? initialCustomer
  const Icon = editing ? Pencil : TicketPlus

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  function close() {
    dialog.current.close()
    onClose()
  }

  function fillCustomer(record, fields) {
    for (const key of ['customer', 'name', 'contact', 'mobile', 'email', 'address']) {
      fields.namedItem(key).value = record[key]
    }
  }

  function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    const { day, time, ...fields } = data
    const jobNumber = fields.id.trim()

    if (jobNumber && tickets.some(ticket => ticket.id !== editing?.id && ticket.id === jobNumber)) {
      form.elements.namedItem('id').setCustomValidity('This job number is already in use.')
      form.reportValidity()
      return
    }

    onSave({
      ...fields,
      id: jobNumber,
      department: fields.department.trim(),
      name: fields.name.trim(),
      issue: fields.issue.trim(),
      date: new Date((day || initialDay) + 'T' + (time || initialTime)),
    })
  }

  return (
    <dialog className="new-ticket" ref={dialog} aria-labelledby="new-title" onCancel={close}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><Icon size={22} /></span>
        <h2 id="new-title">{editing ? 'Edit Ticket' : 'New Ticket'}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={submit}>
        <div className="ticket-fields">
          <section className="ticket-section">
            <h3 className="full"><ContactRound size={18} /> Customer details</h3>
            {!editing && <CustomerPicker onSelect={fillCustomer} />}
            <label>
              Job number
              <input
                name="id"
                defaultValue={editing?.id}
                placeholder={editing?.id || 'Generated automatically'}
                autoComplete="off"
                onInput={event => event.target.setCustomValidity('')}
              />
            </label>
            <label>
              Customer ID
              <input name="customer" defaultValue={customer?.customer ?? ''} />
            </label>
            <label>
              Company name
              <input name="name" defaultValue={customer?.name ?? ''} />
            </label>
            <label>
              Contact person
              <input name="contact" defaultValue={customer?.contact ?? ''} />
            </label>
            <label>
              Mobile number
              <input name="mobile" defaultValue={customer?.mobile ?? ''} type="tel" autoComplete="tel" />
            </label>
            <label>
              Email ID
              <input name="email" defaultValue={customer?.email ?? ''} type="email" autoComplete="email" />
            </label>
            <label className="full">
              Address
              <textarea name="address" defaultValue={customer?.address ?? ''} rows="2" autoComplete="street-address" />
            </label>
          </section>

          <section className="ticket-section">
            <h3 className="full"><ClipboardList size={18} /> Request details</h3>
            <label>
              Department
              <input name="department" defaultValue={editing?.department} />
            </label>
            <ChoicePicker
              label="Priority"
              name="priority"
              value={priority}
              onChange={setPriority}
              options={['Normal', 'High'].map(value => ({ value, label: value }))}
            />
            <fieldset className="full">
              <legend>Request type</legend>
              <div className="request-types">
                {requestTypes.map(option => (
                  <label key={option}>
                    <input
                      type="radio"
                      name="requestType"
                      value={option}
                      defaultChecked={option === (editing?.requestType ?? requestTypes[0])}
                    />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="product-fields full">
              <label>
                Product
                <input name="product" defaultValue={editing?.product} />
              </label>
              <label>
                Brand
                <input name="brand" defaultValue={editing?.brand} />
              </label>
              <label>
                Model number
                <input name="model" defaultValue={editing?.model} />
              </label>
            </div>
            <label className="full">
              Problem or service needed
              <textarea
                name="issue"
                defaultValue={editing?.issue}
                rows="3"
              />
            </label>
            <TicketDateTime date={initialDay} time={initialTime} />
          </section>
        </div>
        <div className="ticket-footer">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit">
            <Check size={17} /> {editing ? 'Save changes' : 'Create ticket'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

