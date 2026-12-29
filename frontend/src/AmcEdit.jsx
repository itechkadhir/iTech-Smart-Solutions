import { useLayoutEffect, useRef } from 'react'
import {
  CalendarDays,
  Check,
  ClipboardList,
  ContactRound,
  Info,
  PenLine,
  SquarePen,
  X,
} from 'lucide-react'
import { categories, period } from '../../shared/amc.mjs'
import { amcDate } from './AmcLookup.jsx'
import { ProductFields } from './AmcRegistration.jsx'
import { MobileDate, MobileTime } from './TicketDateTime.jsx'
import { useRead } from './useRecords.js'
import './AmcEdit.css'

function Fixed({ label, value }) {
  return (
    <label>
      {label}
      <input readOnly value={value || ''} />
    </label>
  )
}

export default function AmcEdit({
  d,
  profile: linkedProfile,
  setDraft,
  totals,
  calls,
  ready,
  busy,
  canSave,
  minStart,
  confirmation,
  close,
  seal,
  setSeal,
  error,
  save,
  sign,
  children,
}) {
  const modal = useRef(null)
  // The pencil can be clicked before the summary's customer lookup completes.
  const lookup = useRead('/amc-lookup', { enabled: !linkedProfile, params: { number: d.number } })
  const profile = linkedProfile ?? lookup.data?.profile
  useLayoutEffect(() => {
    const dialog = modal.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  function update(key, value) {
    setDraft({ ...d, [key]: value })
  }
  function bind(key) {
    return { value: d[key] ?? '', onChange: (event) => update(key, event.target.value) }
  }
  function submit(event) {
    event.preventDefault()
    save()
  }
  function party(role, key, label) {
    return (
      <div className="amc-party">
        <label>
          {label}
          <input required maxLength={255} {...bind(key)} />
        </label>
        <button type="button" className="secondary" disabled={!ready} onClick={() => sign(role)}>
          <PenLine size={16} />
          Sign on Device
        </button>
        {role === 'authorized' && (
          <label className="amc-seal">
            <input type="checkbox" checked={seal} onChange={(e) => setSeal(e.target.checked)} />
            Add company seal
          </label>
        )}
      </div>
    )
  }
  const type = d.type === 'Renewal' ? 'AMC Renewal' : d.type + ' AMC'
  return (
    <dialog
      ref={modal}
      className="new-ticket ticket-create amc-registration amc-contract amc-edit"
      aria-labelledby="amc-edit-title"
      onCancel={(event) => (busy ? event.preventDefault() : close(event))}
    >
      <div className="ticket-heading">
        <span className="ticket-symbol">
          <SquarePen size={22} />
        </span>
        <h2 id="amc-edit-title">Edit AMC</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault()
        }}
      >
        <div className="ticket-fields" inert={busy}>
          <section className="ticket-section amc-three">
            <h3 className="full">
              <CalendarDays />
              Registration details
            </h3>
            <MobileDate day={d.date} onChange={(day) => update('date', day)} />
            <MobileTime
              required
              time={d.time}
              initialTime={d.time}
              onChange={(time) => update('time', time)}
            />
            <Fixed label="Ticket number" value={d.ticketId} />
          </section>
          <section className="ticket-section amc-three">
            <h3 className="full">
              <ContactRound />
              Address details
            </h3>
            <label>
              Customer type
              <select disabled>
                <option>{profile?.type || '—'}</option>
              </select>
            </label>
            <Fixed label="Customer name" value={d.customer.name} />
            <Fixed
              label="Contact person"
              value={profile ? profile.contact || d.customer.name : '—'}
            />
            <Fixed label="Contact number" value={d.customer.mobile} />
            <Fixed label="Email ID" value={d.customer.email} />
            {(profile?.type !== 'Individual' || d.gst) && (
              <label>
                GST number
                <input maxLength={100} {...bind('gst')} />
              </label>
            )}
            <label className="full">
              Address
              <textarea
                aria-label="Address"
                required
                rows={2}
                maxLength={6000}
                {...bind('address')}
              />
            </label>
          </section>
          <section className="ticket-section amc-three">
            <h3 className="full">
              <ClipboardList />
              AMC details
            </h3>
            <label>
              Contract type
              <select disabled>
                <option>{type}</option>
              </select>
            </label>
            <label>
              AMC category
              <select {...bind('category')}>
                {categories.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
            <Fixed label="AMC contract number" value={d.number} />
            <label data-display={amcDate(d.start)}>
              Start date
              <input type="date" required min={minStart} {...bind('start')} />
            </label>
            <label data-display={amcDate(d.expiry)}>
              Expiry date
              <input type="date" required min={d.start} {...bind('expiry')} />
            </label>
            <Fixed label="AMC period" value={period(d.start, d.expiry)} />
            <label>
              Preventive maintenance visits
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{1,5}"
                maxLength={5}
                {...bind('visits')}
              />
            </label>
            <label>
              Breakdown calls
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{1,5}"
                maxLength={5}
                {...bind('breakdowns')}
              />
            </label>
            <Fixed label="Total calls" value={String(calls)} />
            {d.previous && <Fixed label="Previous AMC number" value={d.previous} />}
          </section>
          <ProductFields
            editing
            items={d.items}
            totals={totals}
            setItems={(items) => update('items', items)}
          />
          <section className="ticket-section">
            <h3 className="full">
              <PenLine />
              Signatures
              <a href="/api/amc-terms" target="_blank" rel="noopener noreferrer">
                AMC Terms and Conditions
              </a>
            </h3>
            {confirmation}
            {party('customer', 'receiver', 'Customer signatory')}
            {party('authorized', 'person', 'Authorized signatory')}
            <p className="full amc-edit-note">
              <Info size={16} />
              Save changes before signing.
            </p>
          </section>
        </div>
        <div className="ticket-footer">
          {error && <span role="alert">{error}</span>}
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!canSave}>
            <Check size={17} />
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
      {children}
    </dialog>
  )
}
