import ChoicePicker from './ChoicePicker'
import OptionPopup from './OptionPopup.jsx'
import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardList, ContactRound, Pencil, PhoneCall, TicketPlus, X } from 'lucide-react'
import {
  allowsTicketApproval,
  departmentOptions,
  ticketAmountFields,
  ticketAmountPattern,
} from '../../shared/recordOptions.mjs'
import './NewTicket.css'
import DeviceReview from './signing/DeviceReview.jsx'
import TicketAgreement, { useTicketAgreement } from './signing/TicketAgreement.jsx'
import TicketDateTime from './TicketDateTime.jsx'
import ProductDetails, { initialProducts, productPayload } from './ProductDetails.jsx'

const requestTypes = [
  'Service request',
  'Product sales',
  'Project',
  'AMC',
  'Warranty',
]

const serviceCategories = ['Software', 'Hardware', 'None']

const departments = departmentOptions.map(value => ({ value, label: value }))

function DepartmentPicker() {
  const [department, setDepartment] = useState('')

  return (
    <OptionPopup
      label="Department"
      name="department"
      value={department}
      placeholder="Select department"
      options={departments}
      onChange={setDepartment}
      clearable
    />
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

function RequestFields({ editing, requestType, setRequestType, products, setProducts }) {
  const [category, setCategory] = useState(
    editing?.requestType === 'Product sales' ? editing.serviceCategory ?? '' : '',
  )
  const drafts = useRef(new Map())
  const isSale = requestType === 'Product sales'
  const isWarranty = requestType === 'Warranty'
  const catalog = isSale ? category : 'Manual'
  const showDetails = requestType && (
    !isSale || category || editing?.requestType === 'Product sales'
  )

  function changeRequest(nextRequest, nextCategory) {
    const nextCatalog = nextRequest === 'Product sales' ? nextCategory : 'Manual'
    if (catalog !== nextCatalog) {
      // Keep each type's draft, but submit only the products currently shown.
      drafts.current.set(catalog, products)
      setProducts(drafts.current.get(nextCatalog) ?? initialProducts())
    }
    setRequestType(nextRequest)
    setCategory(nextCategory)
  }

  return (
    <>
      <RequestOptions
        label="Request type"
        name="requestType"
        options={requestTypes}
        value={requestType}
        onChange={next => changeRequest(next, category)}
      />
      {isSale && (
        <RequestOptions
          label="Type"
          name="serviceCategory"
          options={serviceCategories}
          value={category}
          onChange={next => changeRequest(requestType, next)}
        />
      )}
      <div className="request-details full" hidden={!showDetails}>
        <ProductDetails
          key={catalog}
          catalog={catalog}
          showSerialNumbers={isWarranty}
          visible={showDetails}
          lines={products}
          setLines={setProducts}
          required={isWarranty || (
            isSale && ['Hardware', 'Software'].includes(category) &&
            !(editing?.serviceCategory === category && !editing.products?.length)
          )}
        />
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

function draftValues(form, products) {
  return JSON.stringify([Object.fromEntries(new FormData(form)), products])
}

export default function NewTicket({
  onSave,
  initialCustomer,
  editing,
  onClose,
}) {
  const dialog = useRef(null)
  const [requestType, setRequestType] = useState(editing?.requestType ?? '')
  const canApprove = !editing && allowsTicketApproval(requestType)
  const [products, setProducts] = useState(() => initialProducts(editing))
  const [priority, setPriority] = useState(editing?.priority ?? 'Normal')
  const [[initialDay, initialTime]] = useState(() => localTimestamp(editing?.date))
  const customer = editing ?? initialCustomer
  const [customerType, setCustomerType] = useState(customer?.type ?? 'Company')
  const [gst, setGst] = useState(customer?.gst ?? '')
  const agreement = useTicketAgreement()
  const [email, setEmail] = useState(customer?.email ?? '')
  const Icon = editing ? Pencil : TicketPlus
  const PriorityPicker = editing ? ChoicePicker : OptionPopup

  const initial = useRef(null)
  const saving = useRef(false)
  const form = useRef(null)
  const [initialLines] = useState(products)
  useEffect(() => {
    dialog.current.showModal()
    initial.current = draftValues(form.current, initialLines)
  }, [initialLines])

  function dirty() {
    return agreement.waiting || agreement.proof || agreement.alternate !== null ||
      initial.current !== draftValues(form.current, products)
  }

  function canClose() {
    return !saving.current && (!dirty() || window.confirm('Discard unsaved ticket changes?'))
  }

  function close(event) {
    event.preventDefault()
    if (!canClose()) return
    dialog.current.close()
    onClose()
  }

  useEffect(() => {
    const previous = window.location.href
    function navigate(event) {
      if (!dialog.current?.open) return
      const destination = event.destination
      if (destination && (!destination.sameDocument || !event.cancelable)) return
      if ((destination?.url ?? window.location.href) === previous) return
      if (canClose()) {
        dialog.current.close()
        onClose(true)
      } else if (destination) {
        event.preventDefault()
      } else {
        event.stopImmediatePropagation()
        window.history.replaceState(window.history.state, '', previous)
      }
    }
    function warn(event) {
      if (dialog.current?.open && (saving.current || dirty())) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.navigation?.addEventListener('navigate', navigate)
    window.addEventListener('popstate', navigate, true)
    window.addEventListener('hashchange', navigate, true)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.navigation?.removeEventListener('navigate', navigate)
      window.removeEventListener('popstate', navigate, true)
      window.removeEventListener('hashchange', navigate, true)
      window.removeEventListener('beforeunload', warn)
    }
  })

  function ticketData(form) {
    const data = Object.fromEntries(new FormData(form))
    const { day, time, promisedDay, promisedTime, ...fields } = data
    const jobNumber = fields.id.trim()

    return {
      ...(!editing && { status: 'New' }),
      ...fields,
      products: productPayload(products, fields.requestType === 'Warranty'),
      id: jobNumber,
      customer: customer?.customer ?? '',
      department: fields.department.trim(),
      name: fields.name.trim(),
      issue: fields.issue.trim(),
      date: new Date((day || initialDay) + 'T' + (time || initialTime)),
      promisedAt: promisedDay && promisedTime ? new Date(promisedDay + 'T' + promisedTime) : null,
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (saving.current) return
    const form = event.currentTarget
    const data = ticketData(form)
    if (canApprove && agreement.waiting) return
    if (canApprove && agreement.proof && !agreement.matches(data)) {
      agreement.reset()
      return
    }

    function duplicate() {
      if (!form.isConnected || form.elements.namedItem('id').value.trim() !== data.id) return
      form.elements.namedItem('id').setCustomValidity('This job number is already in use.')
      form.reportValidity()
    }

    saving.current = true
    try {
      if (canApprove && agreement.proof) data.agreement = agreement.proof
      const saved = await onSave(data, duplicate)
      if (saved && dialog.current?.open) {
        dialog.current.close()
        onClose()
      }
    } finally {
      saving.current = false
    }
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
      <form ref={form} onSubmit={submit} onChangeCapture={editing ? undefined : () => agreement.reset()}>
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
              <input
                name="email"
                defaultValue={customer?.email ?? ''}
                type="email"
                autoComplete="email"
                onChange={event => {
                  setEmail(event.target.value)
                  agreement.setAlternate(null)
                }}
              />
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
            <PriorityPicker
              label="Priority"
              name="priority"
              value={priority}
              onChange={setPriority}
              options={['Normal', 'High'].map(value => ({ value, label: value }))}
            />
            <RequestFields
              editing={editing}
              requestType={requestType}
              setRequestType={next => {
                if (!allowsTicketApproval(next)) agreement.setAlternate(null)
                setRequestType(next)
              }}
              products={products}
              setProducts={next => {
                agreement.reset()
                setProducts(next)
              }}
            />
          </section>

          <PromisedDateTime value={editing?.promisedAt} />
          <section className="ticket-section" aria-label="Ticket amounts">
            {ticketAmountFields.map(([name, label]) => (
              <label key={name}>
                {label}
                <input
                  name={name}
                  inputMode="decimal"
                  placeholder="0.00"
                  pattern={ticketAmountPattern.source}
                  title="Enter a non-negative amount with up to 10 digits and 2 decimal places."
                  defaultValue={editing?.[name] ?? ''}
                />
              </label>
            ))}
          </section>
          {canApprove && (
            <TicketAgreement agreement={agreement} email={email} ticketData={ticketData} />
          )}
        </div>
        <div className="ticket-footer">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit" disabled={canApprove && agreement.waiting}>
            <Check size={17} /> {editing ? 'Save changes' : 'Create ticket'}
          </button>
        </div>
      </form>
      {canApprove && agreement.device && (
        <DeviceReview
          review={agreement.device.review}
          onSubmit={agreement.device.submit}
          close={() => agreement.reset('Agreement cancelled.')}
        />
      )}
    </dialog>
  )
}
