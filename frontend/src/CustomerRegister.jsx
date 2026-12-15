import { useRecords } from './useRecords.js'
import { useEffect, useRef, useState } from 'react'
import { BookUser, Check, ClipboardList, ContactRound, PhoneCall, Plus, Search, X } from 'lucide-react'
import TicketDateTime from './TicketDateTime'
import './CustomerRegister.css'

function Choices({ label, name, values, initial, onChange }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="request-types">
        {values.map(value => (
          <label key={value}>
            <input
              type="radio"
              name={name}
              value={value}
              defaultChecked={value === initial}
              onChange={() => onChange?.(value)}
            />
            {value}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function CallForm({ entry, calls, onClose, onSave }) {
  const dialog = useRef(null)
  const [status, setStatus] = useState(entry.status ?? 'Pending')
  const [now] = useState(() => {
    const date = new Date()
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()
  })

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    for (const key of Object.keys(data)) data[key] = data[key].trim()

    const duplicate = calls.some(call =>
      call !== entry && call.number.toLowerCase() === data.number.toLowerCase()
    )
    if (duplicate) {
      form.elements.namedItem('number').setCustomValidity('This service call number is already registered.')
    }
    if (!data.requirement) {
      form.elements.requirement.setCustomValidity('Enter the customer requirement.')
    }
    if (form.reportValidity()) onSave(data)
  }

  return (
    <dialog className="new-ticket" ref={dialog} aria-labelledby="call-title" onCancel={onClose}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><PhoneCall size={21} /></span>
        <div>
          <h2 id="call-title">{entry.number ? 'Edit service call' : 'New service call'}</h2>
          <p>Fields marked * are required</p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose}><X size={22} /></button>
      </div>
      <form onSubmit={submit} onInput={event => event.target.setCustomValidity('')}>
        <div className="ticket-fields">
          <section className="ticket-section">
            <h3 className="full"><ContactRound size={18} />Customer details</h3>
            <label>
              <span>Service call number</span>
              <input name="number" defaultValue={entry.number} required pattern=".*\S.*" />
            </label>
            <label>
              <span>Customer name</span>
              <input name="customer" defaultValue={entry.customer} required pattern=".*\S.*" />
            </label>
            <label>Contact number<input type="tel" name="contact" defaultValue={entry.contact} /></label>
            <label>WhatsApp number<input type="tel" name="whatsapp" defaultValue={entry.whatsapp} /></label>
            <label className="full">Email ID<input type="email" name="email" defaultValue={entry.email} /></label>
            <label className="full">Address<textarea name="address" rows="2" defaultValue={entry.address} /></label>
          </section>
          <section className="ticket-section">
            <h3 className="full"><PhoneCall size={18} />Service call</h3>
            <TicketDateTime date={entry.day ?? now.slice(0, 10)} time={entry.time ?? now.slice(11, 16)} />
            <label className="full">
              <span>Customer requirement</span>
              <textarea name="requirement" rows="3" defaultValue={entry.requirement} required />
            </label>
            <label className="full">
              Committed date and time
              <input type="datetime-local" name="committed" defaultValue={entry.committed} />
            </label>
          </section>
          <section className="ticket-section">
            <h3 className="full"><ClipboardList size={18} />Enquiry details</h3>
            <Choices
              label="Enquiry status"
              name="status"
              values={['Pending', 'Completed']}
              initial={status}
              onChange={setStatus}
            />
            <div hidden={status === 'Completed'}>
              <Choices label="Priority" name="priority" initial={entry.priority ?? 'Normal'} values={['Normal', 'High']} />
            </div>
            <label className="full">
              Status date and time
              <input type="datetime-local" name="statusAt" defaultValue={entry.statusAt} />
            </label>
            <label>Attended by<input name="attendant" defaultValue={entry.attendant} /></label>
            <label>Invoice number<input name="invoice" defaultValue={entry.invoice} /></label>
          </section>
        </div>
        <div className="ticket-footer">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary"><Check size={17} />Save call</button>
        </div>
      </form>
    </dialog>
  )
}

export default function CustomerRegister({ active }) {
  const { records: calls, save: persist, loading, error, retry } = useRecords('/calls')
  const [entry, setEntry] = useState(null)
  const [search, setSearch] = useState('')
  if (loading || error) {
    return (
      <div className="tickets">
        <h1>Customer Register</h1>
        {loading ? <p role="status">Loading...</p> : (
          <div className="line panel" role="alert">
            {error}
            <button className="secondary" onClick={retry}>Retry</button>
          </div>
        )}
      </div>
    )
  }

  const query = search.trim().toLowerCase()
  const results = calls.filter(call =>
    [call.number, call.customer, call.contact, call.whatsapp].some(value => value.toLowerCase().includes(query))
  )

  async function save(call) {
    if (!await persist(entry.number ? 'PUT' : 'POST', entry.number, call)) return
    setSearch('')
    setEntry(null)
  }

  return (
    <div className="tickets register">
      <div className="line">
        <h1>Customer Register</h1>
        <button className="primary" onClick={() => setEntry({})}><Plus size={18} />New call</button>
      </div>
      <section className="panel">
        <div className="line">
          <h2>Service calls ({results.length})</h2>
          <label className="call-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search service calls"
              placeholder="Customer, phone or call number"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
        </div>
        {!results.length && (
          <div className="call-empty">
            <BookUser size={36} />
            <strong>{query ? 'No matching calls' : 'No service calls yet'}</strong>
            <p>{query ? 'Try a different name or number.' : 'Select New call to register a customer request.'}</p>
          </div>
        )}
        {results.map(call => (
          <article className="call-row" key={call.number}>
            <div>
              <strong>{call.customer}</strong>
              <p>{call.number} &middot; {new Date(call.day + 'T' + call.time).toLocaleString('en-IN', {
                dateStyle: 'medium', timeStyle: 'short',
              })}</p>
              <p>{call.requirement}</p>
            </div>
            <div className="line">
              {call.status === 'Pending' && call.priority === 'High' && <strong>High priority</strong>}
              <span>{call.status}</span>
              <button className="secondary" onClick={() => setEntry(call)}>View / edit</button>
            </div>
          </article>
        ))}
      </section>
      {active && entry && <CallForm entry={entry} calls={calls} onClose={() => setEntry(null)} onSave={save} />}
    </div>
  )
}
