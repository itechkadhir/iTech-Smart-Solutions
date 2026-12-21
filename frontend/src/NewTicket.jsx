import ChoicePicker from './ChoicePicker'
import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardList, ContactRound, Pencil, TicketPlus, X } from 'lucide-react'
import './NewTicket.css'
import TicketDateTime from './TicketDateTime.jsx'

const departmentOptions = [
  '',
  'IT',
  'SECURITY',
  'ELECTRICAL',
  'RETAIL',
  'AUDIO VIDEO AV',
  'INTERCOM',
  'SOFTWARE',
].map(value => ({ value, label: value || 'Select department' }))

const requestTypes = [
  'Service request',
  'Product sales',
  'Project',
  'AMC',
]

const serviceCategories = ['Software', 'Hardware', 'None']

function RequestOptions({ label, name, options, value, onChange }) {
  return (
    <fieldset className="full">
      <legend>{label}</legend>
      <div className="request-types">
        {options.map(option => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function RequestFields({ editing }) {
  const [requestType, setRequestType] = useState(editing?.requestType ?? '')
  const [category, setCategory] = useState(editing?.serviceCategory ?? '')
  const isService = requestType === 'Service request'
  const showDetails = requestType && (
    !isService || category || editing?.requestType === 'Service request'
  )

  return (
    <>
      <RequestOptions
        label="Request type"
        name="requestType"
        options={requestTypes}
        value={requestType}
        onChange={setRequestType}
      />
      {isService && (
        <RequestOptions
          label="Type"
          name="serviceCategory"
          options={serviceCategories}
          value={category}
          onChange={setCategory}
        />
      )}
      <div className="request-details full" hidden={!showDetails}>
        <div className="product-fields">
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
        <label>
          Problem or service needed
          <textarea
            name="issue"
            defaultValue={editing?.issue}
            rows="3"
          />
        </label>
      </div>
    </>
  )
}

function localTimestamp(now = new Date()) {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16).split('T')
}

export default function NewTicket({
  onSave,
  initialCustomer,
  editing,
  onClose,
}) {
  const dialog = useRef(null)
  const [department, setDepartment] = useState('')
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

  function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    const { day, time, ...fields } = data
    const jobNumber = fields.id.trim()

    function duplicate() {
      if (!form.isConnected || form.elements.namedItem('id').value.trim() !== jobNumber) return
      form.elements.namedItem('id').setCustomValidity('This job number is already in use.')
      form.reportValidity()
    }

    onSave({
      ...fields,
      id: jobNumber,
      customer: customer?.customer ?? '',
      department: fields.department.trim(),
      name: fields.name.trim(),
      issue: fields.issue.trim(),
      date: new Date((day || initialDay) + 'T' + (time || initialTime)),
    }, duplicate)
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
          <section className={editing ? 'ticket-section' : 'ticket-section new-ticket-customer'}>
            <h3 className="full"><ContactRound size={18} /> Customer details</h3>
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
              {editing ? 'Company name' : 'Customer name'}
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
            {editing ? (
              <label>
                Department
                <input name="department" defaultValue={editing.department} />
              </label>
            ) : (
              <ChoicePicker
                label="Department"
                name="department"
                value={department}
                onChange={setDepartment}
                options={departmentOptions}
              />
            )}
            <ChoicePicker
              label="Priority"
              name="priority"
              value={priority}
              onChange={setPriority}
              options={['Normal', 'High'].map(value => ({ value, label: value }))}
            />
            <RequestFields editing={editing} />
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
