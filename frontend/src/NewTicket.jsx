import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardList, ContactRound, TicketPlus, X } from 'lucide-react'
import CustomerType from './CustomerType.jsx'
import './NewTicket.css'

const requestTypes = [
  'Service request / Calls',
  'Product sales',
  'New project / Installation',
  'AMC',
]

function localTimestamp() {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16).split('T')
}

export default function NewTicket({ tickets, onCreate, initialType, sourceTicket, onClose }) {
  const dialog = useRef(null)
  const [type, setType] = useState(initialType)
  const [[date, time]] = useState(localTimestamp)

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

    if (tickets.some(ticket => ticket.id === jobNumber)) {
      form.elements.namedItem('id').setCustomValidity('This job number is already in use.')
      form.reportValidity()
      return
    }

    if (!fields.issue.trim()) {
      form.elements.issue.setCustomValidity('Describe the request.')
      form.reportValidity()
      return
    }

    dialog.current.close()
    onCreate({
      ...fields,
      id: jobNumber,
      department: fields.department.trim(),
      name: fields.name.trim(),
      type,
      date: new Date(day + 'T' + time),
    })
  }

  return (
    <dialog className="new-ticket" ref={dialog} aria-labelledby="new-title" onCancel={close}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><TicketPlus size={22} /></span>
        <div>
          <h2 id="new-title">New Ticket</h2>
          <p>{sourceTicket ? `Follow-up for ${sourceTicket.name}` : 'Fields marked * are required'}</p>
        </div>
        <button type="button" aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={submit}>
        <div className="ticket-fields">
          <section className="ticket-section">
            <div className="line full">
              <h3><ContactRound size={18} /> Customer details</h3>
              <CustomerType value={type} onChange={setType} />
            </div>
            <label>
              <span>Job number</span>
              <input
                name="id"
                required
                pattern=".*\S.*"
                autoComplete="off"
                onInput={event => event.target.setCustomValidity('')}
              />
            </label>
            <label>
              Customer ID
              <input name="customer" defaultValue={sourceTicket?.customer ?? ''} />
            </label>
            <label>
              <span>{type === 'Company' ? 'Company name' : 'Customer name'}</span>
              <input name="name" defaultValue={sourceTicket?.name ?? ''} required pattern=".*\S.*" />
            </label>
            <label>
              Contact person
              <input name="contact" defaultValue={sourceTicket?.contact ?? ''} />
            </label>
            <label>
              Mobile number
              <input name="mobile" defaultValue={sourceTicket?.mobile ?? ''} type="tel" autoComplete="tel" />
            </label>
            <label>
              Email ID
              <input name="email" defaultValue={sourceTicket?.email ?? ''} type="email" autoComplete="email" />
            </label>
            <label className="full">
              Address
              <textarea name="address" defaultValue={sourceTicket?.address ?? ''} rows="2" autoComplete="street-address" />
            </label>
          </section>

          <section className="ticket-section">
            <h3 className="full"><ClipboardList size={18} /> Request details</h3>
            <label>
              Department
              <input name="department" />
            </label>
            <label>
              Priority
              <select name="priority" defaultValue="Medium">
                <option>Low</option>
                <option>Medium</option>
                <option>High</option>
                <option>Urgent</option>
              </select>
            </label>
            <fieldset className="full">
              <legend>Request type</legend>
              <div className="request-types">
                {requestTypes.map(option => (
                  <label key={option}>
                    <input
                      type="radio"
                      name="requestType"
                      value={option}
                      defaultChecked={option === requestTypes[0]}
                    />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="product-fields full">
              <label>
                Product
                <input name="product" />
              </label>
              <label>
                Brand
                <input name="brand" />
              </label>
              <label>
                Model number
                <input name="model" />
              </label>
            </div>
            <label className="full">
              <span>Problem or service needed</span>
              <textarea
                name="issue"
                rows="3"
                required
                onInput={event => event.target.setCustomValidity('')}
              />
            </label>
            <label>
              <span>Date</span>
              <input name="day" type="date" defaultValue={date} required />
            </label>
            <label>
              <span>Time</span>
              <input name="time" type="time" defaultValue={time} required />
            </label>
          </section>
        </div>
        <div className="ticket-footer">
          <small>Refreshing clears new tickets.</small>
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit">
            <Check size={17} /> Create ticket
          </button>
        </div>
      </form>
    </dialog>
  )
}

