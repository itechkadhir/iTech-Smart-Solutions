import { AmcLookup, ExistingFields, nextPeriod, amcDate } from './AmcLookup.jsx'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays,
  Check,
  ClipboardCheck,
  ClipboardList,
  ContactRound,
  Package,
  PenLine,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import { amcTotals, period, categories } from '../../shared/amc.mjs'
import { amountInWords, currency } from './reportAmounts.js'
import CustomerLookup from './CustomerMatches.jsx'
import TicketDateTime from './TicketDateTime.jsx'
import './AmcRegistration.css'

const blank = { brand: '', description: '', model: '', serial: '', hsn: '', rate: '', quantity: '1' }
const emptyCustomer = {
  type: 'Company',
  customer: '',
  name: '',
  contact: '',
  mobile: '',
  email: '',
  address: '',
  gst: '',
}

export function RenewalConfirmation({ confirmed, setConfirmed, disabled }) {
  return (
    <label className="full amc-seal">
      <input
        type="checkbox"
        required
        name="confirmed"
        checked={confirmed}
        disabled={disabled}
        onChange={(event) => setConfirmed(event.target.checked)}
      />
      I confirm the renewed coverage, dates, charges and AMC terms.
    </label>
  )
}

export function ProductFields({ items, setItems, totals, renewal, editing = false }) {
  function input(i, key, label, maxLength, props = {}) {
    const Control = editing && ['description', 'serial'].includes(key) ? 'textarea' : 'input'
    return (
      <label
        data-display={
          renewal && key === 'rate' && amcTotals([items[i]])
            ? currency.format(Number(items[i].rate)).replace('₹', '')
            : undefined
        }
      >
        {label}
        <Control
          aria-label={Control === 'textarea' ? label : undefined}
          rows={Control === 'textarea' ? 1 : undefined}
          value={items[i][key] ?? ''}
          maxLength={maxLength}
          {...props}
          onChange={(e) =>
            setItems(items.map((item, n) => (i === n ? { ...item, [key]: e.target.value } : item)))
          }
        />
      </label>
    )
  }
  const money = (value) => (value == null ? '—' : currency.format(value / 100))
  return (
    <section className="ticket-section">
      <h3 className="full">
        <Package />
        Product details
        <button
          className="secondary"
          type="button"
          disabled={items.length >= 50}
          onClick={() => setItems([...items, blank])}
        >
          <Plus /> Add product
        </button>
      </h3>
      {items.map((item, i) => (
        <div className="full amc-product" key={i}>
          <div className="amc-four">
            {input(i, 'brand', 'Brand Name', 255)}
            {input(i, 'description', 'Description', 2000, { required: true })}
            {input(i, 'model', 'Model number', 255)}
            {input(i, 'serial', 'Serial number', 1000)}
          </div>
          <div className="amc-four">
            {input(i, 'hsn', 'HSN code', 32)}
            {input(i, 'rate', 'Rate (₹)', 12, {
              required: true,
              inputMode: 'decimal',
              pattern: '[0-9]{1,9}([.][0-9]{1,2})?',
              title: 'Enter a rate with up to two decimal places.',
            })}
            {input(i, 'quantity', 'Quantity', 5, {
              required: true,
              inputMode: 'numeric',
              pattern: '[1-9][0-9]{0,4}',
            })}
            <label>
              Amount (₹)
              <input
                readOnly
                value={
                  renewal
                    ? money(amcTotals([item])?.subtotal).replace('₹', '')
                    : money(amcTotals([item])?.subtotal)
                }
              />
            </label>
          </div>
          {items.length > 1 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setItems(items.filter((_, j) => i !== j))}
            >
              Remove product {i + 1}
            </button>
          )}
        </div>
      ))}
      <div className="full amc-four amc-summary" aria-live="polite">
        {['Subtotal', 'SGST (9%)', 'CGST (9%)', 'Grand total'].map((label, i) => (
          <div key={label}>
            {label}
            <strong>{money([totals?.subtotal, totals?.tax, totals?.tax, totals?.total][i])}</strong>
          </div>
        ))}
      </div>
      {!renewal && (
        <div className="full">
          <b>Amount in words:</b> {totals ? amountInWords(totals.total) : '—'}
        </div>
      )}
    </section>
  )
}

export default function AmcRegistration({ ticket, preview, onSave, onSaved, onClose, original = null }) {
  const [submissionId] = useState(() => ticket.submissionId ?? crypto.randomUUID())
  const renewal = ticket.amcType === 'AMC Renewal'
  const existing = ticket.amcType === 'Existing AMC'
  const linked = existing || renewal
  const [source, setSource] = useState(original)
  const [confirmed, setConfirmed] = useState(false)
  const [category, setCategory] = useState(original?.category || categories[0])
  const [person, setPerson] = useState('')
  const modal = useRef(null)
  const changed = useRef(false)
  const [profile, setProfile] = useState(original?.profile || ticket)
  const [items, setItems] = useState(original?.items || [blank])
  const [start, setStart] = useState(() => original && renewal ? nextPeriod(original.expiry).start : '')
  const [expiry, setExpiry] = useState(() => original && renewal ? nextPeriod(original.expiry).expiry : linked ? '' : ticket.amcExpiry || '')
  const [visits, setVisits] = useState(original?.visits || '')
  const [breakdowns, setBreakdowns] = useState(original?.breakdowns || '')
  const [receiver, setReceiver] = useState(null)
  const [busy, setBusy] = useState(false)
  const [sealed, setSealed] = useState(false)
  const totals = amcTotals(items)
  useLayoutEffect(() => {
    const dialog = modal.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function loadContract(record) {
    if (record?.revision && record.revision === source?.revision) return
    setSource(record)
    setConfirmed(false)
    setReceiver(null)
    setSealed(false)
    setPerson('')
    setProfile(record?.profile || emptyCustomer)
    if (!renewal) return
    const dates = record ? nextPeriod(record.expiry) : null
    setCategory(record?.category || categories[0])
    setStart(dates?.start || '')
    setExpiry(dates?.expiry || '')
    setVisits(record?.visits || '')
    setBreakdowns(record?.breakdowns || '')
    setItems(record?.items || [blank])
  }
  function close(event) {
    event.preventDefault()
    event.stopPropagation()
    if (
      !busy &&
      (!changed.current || window.confirm('Discard registration changes and return to New Ticket?'))
    )
      onClose()
  }
  function customerField(key, label, maxLength = 255, type = 'text') {
    return (
      <label>
        {label}
        <input
          type={type}
          maxLength={maxLength}
          required={key === 'name'}
          value={profile[key] ?? ''}
          onChange={(e) => setProfile({ ...profile, [key]: e.target.value })}
        />
      </label>
    )
  }
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    const role = event.nativeEvent.submitter?.value || ''
    if (linked && !source) return window.alert('Find a saved AMC first.')
    if (renewal && !confirmed) return window.alert('Confirm the renewal details and terms.')
    if ((!existing && !totals) || (!renewal && (!fields.day || !fields.time)))
      return window.alert('Check the registration date, time and product prices.')
    if (
      role &&
      !window.confirm('Save the ticket and AMC contract now to review and sign on this device?')
    )
      return
    const customer = Object.fromEntries(
      Object.keys(emptyCustomer).map((key) => [key, profile[key] ?? '']),
    )
    const payload = {
      ...ticket,
      ...customer,
      submissionId,
      gst: profile.type === 'Company' ? profile.gst || '' : '',
      id: fields.id.trim(),
      date: renewal ? ticket.date : new Date(fields.day + 'T' + fields.time),
      amcExpiry: linked ? source.expiry : expiry,
      amcNumber: linked ? source.number : fields.number.trim(),
      ...(existing && {
        issue: fields.issue,
        priority: fields.priority,
        promisedAt:
          fields.promisedDay && fields.promisedTime
            ? new Date(fields.promisedDay + 'T' + fields.promisedTime)
            : null,
      }),
      registration: existing
        ? { revision: source.revision, productIndex: Number(fields.productIndex) }
        : {
            ...(renewal && { revision: source.revision, confirmed }),
            date: fields.day || ticket.day,
            time: fields.time || ticket.time,
            start,
            expiry,
            visits,
            breakdowns,
            category: fields.category,
            items,
            receiver: fields.receiver,
            person: fields.person,
          },
    }
    setBusy(true)
    try {
      const result = await onSave(payload, () =>
        window.alert('This ticket number is already in use.'),
      )
      if (result) onSaved({ id: result.id, initialRole: role, initialSeal: sealed })
    } finally {
      setBusy(false)
    }
  }
  const ticketNumber = (
    <label>
      Ticket number
      <input
        name="id"
        maxLength={100}
        defaultValue={ticket.id}
        placeholder={preview || 'Generated automatically'}
      />
    </label>
  )
  const registrationFields = (
    <>
      <TicketDateTime date={ticket.day} time={ticket.time} splitTime />
      {ticketNumber}
    </>
  )
  return createPortal(
    <div className="tickets" onCancel={(e) => e.stopPropagation()}>
      <dialog
        ref={modal}
        className="new-ticket ticket-create amc-registration"
        aria-labelledby="amc-title"
        onCancel={close}
      >
        <div className="ticket-heading">
          <span className="ticket-symbol">
            {renewal ? <RefreshCw size={22} /> : <ClipboardCheck size={22} />}
          </span>
          <h2 id="amc-title">{linked ? ticket.amcType : 'AMC Registration'}</h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={close}>
            <X size={20} />
          </button>
        </div>
        <form
          onSubmit={submit}
          onChangeCapture={(event) => {
            if (
              renewal &&
              event.target.type !== 'checkbox' &&
              !['id', 'person'].includes(event.target.name)
            )
              setConfirmed(false)
            changed.current = true
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault()
          }}
        >
          <div className="ticket-fields" inert={busy}>
            {linked ? (
              <AmcLookup
                initial={ticket.amcNumber}
                customer={profile.customer}
                renewal={renewal}
                source={source}
                onResult={loadContract}
              >
                {registrationFields}
              </AmcLookup>
            ) : (
              <section className="ticket-section amc-three">
                <h3 className="full">
                  <CalendarDays />
                  Registration details
                </h3>
                {registrationFields}
              </section>
            )}
            <section className="ticket-section amc-three">
              <h3 className="full">
                <ContactRound />
                Address details
              </h3>
              <CustomerLookup
                customer={profile.customer}
                onSelect={(record) => {
                  setConfirmed(false)
                  changed.current = true
                  if (linked && source && record?.customer !== source.profile.customer)
                    loadContract(null)
                  setProfile(record || emptyCustomer)
                  setReceiver(null)
                }}
              />
              <label>
                Customer type
                <select
                  value={profile.type}
                  onChange={(e) => setProfile({ ...profile, type: e.target.value })}
                >
                  <option>Company</option>
                  <option>Individual</option>
                </select>
              </label>
              {customerField('name', 'Customer name')}
              {customerField('contact', 'Contact person')}
              {customerField('mobile', 'Contact number', 50, 'tel')}
              {customerField('email', 'Email ID', 320, 'email')}
              {profile.type === 'Company' && customerField('gst', 'GST number', 50)}
              <label className="full">
                Address
                <textarea
                  required
                  rows={2}
                  maxLength={6000}
                  value={profile.address || ''}
                  onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                />
              </label>
            </section>
            {existing ? (
              <ExistingFields source={source} ticket={ticket} />
            ) : (
              <>
                <section className="ticket-section amc-three">
                  <h3 className="full">
                    <ClipboardList />
                    {renewal ? 'Renewal details' : 'AMC details'}
                  </h3>
                  {renewal ? (
                    <>
                      {ticketNumber}
                      <label>
                        New AMC number
                        <input readOnly placeholder="Assigned on save" />
                      </label>
                    </>
                  ) : (
                    <label>
                      Contract type
                      <select disabled>
                        <option>New AMC</option>
                      </select>
                    </label>
                  )}
                  <label>
                    AMC category
                    <select
                      name="category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      {categories.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  {!renewal && (
                    <label>
                      AMC contract number
                      <input
                        name="number"
                        defaultValue={ticket.amcNumber}
                        maxLength={100}
                        placeholder="Assigned on save"
                      />
                    </label>
                  )}
                  <label data-display={renewal ? amcDate(start) : undefined}>
                    Start date
                    <input
                      required
                      type="date"
                      min={renewal && source ? nextPeriod(source.expiry).start : undefined}
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </label>
                  <label data-display={renewal ? amcDate(expiry) : undefined}>
                    Expiry date
                    <input
                      required
                      type="date"
                      value={expiry}
                      min={start}
                      onChange={(e) => setExpiry(e.target.value)}
                    />
                  </label>
                  <label>
                    AMC period
                    <input readOnly value={period(start, expiry)} />
                  </label>
                  <label>
                    Preventive maintenance visits
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{1,5}"
                      maxLength={5}
                      value={visits}
                      onChange={(e) => setVisits(e.target.value)}
                    />
                  </label>
                  <label>
                    Breakdown calls
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{1,5}"
                      maxLength={5}
                      value={breakdowns}
                      onChange={(e) => setBreakdowns(e.target.value)}
                    />
                  </label>
                  <label>
                    Total calls
                    <input
                      readOnly
                      value={
                        /^\d+$/.test(visits) && /^\d+$/.test(breakdowns)
                          ? Number(visits) + Number(breakdowns)
                          : ''
                      }
                    />
                  </label>
                </section>
                <ProductFields
                  renewal={renewal}
                  items={items}
                  setItems={(next) => {
                    changed.current = true
                    setConfirmed(false)
                    setItems(next)
                  }}
                  totals={totals}
                />
                <section className="ticket-section">
                  <h3 className="full">
                    <PenLine />
                    {renewal ? 'Customer confirmation' : 'Signatures'}
                    <a href="/api/amc-terms" target="_blank" rel="noopener noreferrer">
                      AMC Terms and Conditions
                    </a>
                  </h3>
                  {renewal && (
                    <RenewalConfirmation
                      confirmed={confirmed}
                      setConfirmed={setConfirmed}
                      disabled={!source || start <= source.expiry || expiry < start}
                    />
                  )}
                  <div className="amc-party">
                    <label>
                      Customer signatory
                      <input
                        name="receiver"
                        required
                        maxLength={255}
                        value={receiver ?? (profile.contact || profile.name || '')}
                        onChange={(e) => setReceiver(e.target.value)}
                      />
                    </label>
                    <button
                      className="secondary"
                      type="submit"
                      disabled={linked && !source}
                      value="customer"
                    >
                      <PenLine size={16} />
                      Sign on Device
                    </button>
                  </div>
                  <div className="amc-party">
                    <label>
                      Authorized signatory
                      <input
                        name="person"
                        required
                        maxLength={255}
                        value={person}
                        onChange={(e) => setPerson(e.target.value)}
                      />
                    </label>
                    <button
                      className="secondary"
                      type="submit"
                      disabled={linked && !source}
                      value="authorized"
                    >
                      <PenLine size={16} />
                      Sign on Device
                    </button>
                    <label className="amc-seal">
                      <input
                        type="checkbox"
                        checked={sealed}
                        onChange={(e) => setSealed(e.target.checked)}
                      />
                      Add company seal
                    </label>
                  </div>
                </section>
              </>
            )}
          </div>
          <div className="ticket-footer">
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={busy || (linked && !source)} className="primary">
              <Check size={17} />
              {busy ? 'Saving…' : existing ? 'Create ticket' : renewal ? 'Renew AMC' : 'Save AMC'}
            </button>
          </div>
        </form>
      </dialog>
    </div>,
    document.body,
  )
}
