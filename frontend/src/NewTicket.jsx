import ChoicePicker from './ChoicePicker'
import CustomerDialog from './CustomerDialog.jsx'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ClipboardList, ContactRound, Pencil, PhoneCall, TicketPlus, X } from 'lucide-react'
import './NewTicket.css'
import TicketDateTime from './TicketDateTime.jsx'

const departmentOptions = [
  'IT',
  'SECURITY',
  'ELECTRICAL',
  'RETAIL',
  'AUDIO VIDEO AV',
  'INTERCOM',
  'SOFTWARE',
]

const requestTypes = [
  'Service request',
  'Product sales',
  'Project',
  'AMC',
]

const serviceCategories = ['Software', 'Hardware', 'None']

function DepartmentPicker() {
  const [department, setDepartment] = useState('')
  const [open, setOpen] = useState(false)

  function choose(value) {
    setDepartment(value)
    setOpen(false)
  }

  return (
    <div className="department-field" onCancel={event => event.stopPropagation()}>
      <input type="hidden" name="department" value={department} />
      <label>
        Department
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Department: ${department || 'Select department'}`}
          onClick={() => setOpen(true)}
        >
          {department || 'Select department'}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </label>
      {open && (
        <CustomerDialog
          title="Select department"
          icon={ClipboardList}
          className="department-dialog"
          onClose={() => setOpen(false)}
        >
          <div className="department-options">
            {departmentOptions.map(value => (
              <button
                key={value}
                type="button"
                aria-pressed={department === value}
                data-initial-focus={value === (department || departmentOptions[0]) || undefined}
                onClick={() => choose(value)}
              >
                {value}
                {department === value && <Check size={17} aria-hidden="true" />}
              </button>
            ))}
            {department && (
              <button type="button" onClick={() => choose('')}>Clear selection</button>
            )}
          </div>
        </CustomerDialog>
      )}
    </div>
  )
}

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

function PromisedDateTime({ value }) {
  const [[day, time], setPromise] = useState(() =>
    value ? localTimestamp(new Date(value)) : ['', ''],
  )

  return (
    <section className="ticket-section" aria-label="Promised date and time">
      <label>
        Promised date
        <input
          type="date"
          name="promisedDay"
          value={day}
          required={Boolean(time)}
          onChange={event => setPromise([event.target.value, time])}
        />
      </label>
      <label>
        Promised time
        <input
          type="time"
          name="promisedTime"
          value={time}
          required={Boolean(day)}
          onChange={event => setPromise([day, event.target.value])}
        />
      </label>
    </section>
  )
}

export default function NewTicket({
  onSave,
  initialCustomer,
  editing,
  onClose,
}) {
  const dialog = useRef(null)
  const [priority, setPriority] = useState(editing?.priority ?? 'Normal')
  const [[initialDay, initialTime]] = useState(() => localTimestamp(editing?.date))
  const customer = editing ?? initialCustomer
  const [customerType, setCustomerType] = useState(customer?.type ?? 'Company')
  const [gst, setGst] = useState(customer?.gst ?? '')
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
    const { day, time, promisedDay, promisedTime, ...fields } = data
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
      promisedAt: promisedDay && promisedTime ? new Date(promisedDay + 'T' + promisedTime) : null,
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
          <section className="ticket-section" aria-labelledby="called-title">
            <h3 className="full" id="called-title"><PhoneCall size={18} /> Customer called</h3>
            <TicketDateTime date={initialDay} time={initialTime} />
          </section>

          <section className={editing ? 'ticket-section' : 'ticket-section new-ticket-customer'}>
            <h3 className="full"><ContactRound size={18} /> Customer details</h3>
            <label className="full">
              Customer type
              <select
                name="type"
                value={customerType}
                onChange={event => setCustomerType(event.target.value)}
              >
                <option>Company</option>
                <option>Individual</option>
              </select>
            </label>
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
              {editing && customerType === 'Company' ? 'Company name' : 'Customer name'}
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
            {customerType === 'Company' && (
              <label>
                GST number
                <input
                  name="gst"
                  value={gst}
                  onChange={event => setGst(event.target.value)}
                  maxLength={50}
                />
              </label>
            )}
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
              <DepartmentPicker />
            )}
            <ChoicePicker
              label="Priority"
              name="priority"
              value={priority}
              onChange={setPriority}
              options={['Normal', 'High'].map(value => ({ value, label: value }))}
            />
            <RequestFields editing={editing} />
          </section>

          <PromisedDateTime value={editing?.promisedAt} />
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
