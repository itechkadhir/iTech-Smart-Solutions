import ChoicePicker from './ChoicePicker'
import { TicketCustomerSearch } from './CustomerMatches.jsx'
import OptionPopup from './OptionPopup.jsx'
import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardList, ContactRound, Pencil, PhoneCall, TicketPlus, X } from 'lucide-react'
import {
  allowsTicketApproval,
  departmentOptions,
  promiseError,
  ticketAmountFields,
  ticketAmountPattern,
} from '../../shared/recordOptions.mjs'
import { serviceSubtypes } from './tickets.js'
import './NewTicket.css'
import DeviceReview from './signing/DeviceReview.jsx'
import TicketAgreement, { useTicketAgreement } from './signing/TicketAgreement.jsx'
import useDraftNavigation from './useDraftNavigation.js'
import TicketDateTime from './TicketDateTime.jsx'
import ProductDetails, { initialProducts, productPayload } from './ProductDetails.jsx'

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

const requestGroups = [
  { value: 'Service', label: 'Service' },
  { value: 'Product sales', label: 'Sales' },
  { value: 'Project', label: 'Project' },
]

function RequestOptions({ label, name, options, value, onChange, required = false }) {
  return (
    <fieldset className="full">
      <legend>{label}</legend>
      <div className="request-types">
        {options.map(({ value: option, label: text }) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              required={required}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function RequestFields({ editing, requestType, setRequestType, products, setProducts }) {
  const drafts = useRef(new Map())
  const isSale = requestType === 'Product sales'
  const isWarranty = requestType === 'Warranty'
  const isService = requestType === 'Service' || serviceSubtypes.some(item => item.value === requestType)
  const showDetails = Boolean(requestType) && requestType !== 'Service'

  function changeRequest(nextRequest) {
    const nextIsSale = nextRequest === 'Product sales'
    if (isSale !== nextIsSale) {
      // Keep catalog selections separate from manually entered products.
      drafts.current.set(isSale, products)
      setProducts(drafts.current.get(nextIsSale) ?? initialProducts())
    }
    setRequestType(nextRequest)
  }

  return (
    <>
      <RequestOptions
        label="Request type"
        name="requestType"
        options={requestGroups}
        value={isService ? 'Service' : requestType}
        onChange={changeRequest}
      />
      {isService && (
        <RequestOptions
          label="Service type"
          name="serviceSubtype"
          options={serviceSubtypes}
          value={requestType}
          onChange={changeRequest}
          required
        />
      )}
      <div className="request-details full" hidden={!showDetails}>
        <ProductDetails
          key={isSale}
          manual={!isSale}
          showSerialNumbers={isWarranty}
          visible={showDetails}
          lines={products}
          setLines={setProducts}
          required={isWarranty || (
            isSale && editing?.requestType === 'Product sales' &&
            ['Hardware', 'Software'].includes(editing.serviceCategory) && editing.products?.length > 0
          )}
        />
        <label style={isSale ? { display: 'none' } : undefined}>
          Problem or service needed
          <textarea
            name="issue"
            disabled={isSale}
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

function PromisedDateTime({ value, locked }) {
  const [[day, time], setPromise] = useState(() =>
    value ? localTimestamp(new Date(value)) : ['', ''],
  )

  return (
    <section className="ticket-section" inert={locked} aria-label="Requested date and time">
      <label>
        Requested date
        <input
          type="date"
          name="promisedDay"
          value={day}
          required={Boolean(time)}
          onChange={event => setPromise([event.target.value, time])}
        />
      </label>
      <label>
        Requested time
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
  onCreated,
  onApproved,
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
  const [requestId] = useState(() => editing ? null : crypto.randomUUID())
  const [customer, setCustomer] = useState(editing ?? initialCustomer)
  const [customerType, setCustomerType] = useState(customer?.type ?? 'Company')
  const [gst, setGst] = useState(customer?.gst ?? '')
  const form = useRef(null)
  const agreement = useTicketAgreement(null, onApproved, id => {
    form.current.elements.namedItem('id').value = id
    onCreated()
  })
  const locked = Boolean(agreement.creating || agreement.created)
  const [email, setEmail] = useState(customer?.email ?? '')
  const Icon = editing ? Pencil : TicketPlus
  const PriorityPicker = editing ? ChoicePicker : OptionPopup

  const initial = useRef(null)
  const saving = useRef(false)
  const [initialLines] = useState(products)
  useEffect(() => {
    dialog.current.showModal()
    initial.current = draftValues(form.current, initialLines)
  }, [initialLines])

  function selectCustomer(next) {
    if (locked || saving.current) return
    agreement.reset()
    agreement.setAlternate(null)
    setCustomer(next)
    setCustomerType(next.type ?? 'Company')
    setGst(next.gst ?? '')
    setEmail(next.email ?? '')

    // Replace manually edited values too, including fields missing on the new record.
    const fields = form.current.elements
    for (const key of ['name', 'contact', 'mobile', 'email', 'address']) {
      fields.namedItem(key).value = next[key] ?? ''
    }
    fields.namedItem('name').focus()
  }

  function dirty() {
    if (agreement.created) return false
    return agreement.waiting || agreement.proof || agreement.alternate !== null ||
      initial.current !== draftValues(form.current, products)
  }

  function canClose() {
    return !saving.current && !agreement.creating && (!dirty() || window.confirm('Discard unsaved ticket changes?'))
  }

  function close(event) {
    event.preventDefault()
    if (!canClose()) return
    dialog.current.close()
    onClose()
  }

  useDraftNavigation(dialog, onClose, canClose, () => saving.current || dirty())

  function ticketData(form) {
    const data = Object.fromEntries(new FormData(form))
    const { day, time, promisedDay, promisedTime, serviceSubtype, ...fields } = data
    if (fields.requestType === 'Service') {
      if (!serviceSubtype) return null
      fields.requestType = serviceSubtype
    }
    const date = new Date((day || initialDay) + 'T' + (time || initialTime))
    const promisedAt = promisedDay && promisedTime ? new Date(promisedDay + 'T' + promisedTime) : null
    const unchanged = editing && date.getTime() === editing.date.getTime() &&
      promisedAt?.getTime() === Date.parse(editing.promisedAt)
    if (!unchanged && promisedAt && promisedAt < date) {
      const field = form.elements.namedItem('promisedTime')
      field.setCustomValidity(promiseError)
      field.reportValidity()
      field.setCustomValidity('')
      return null
    }
    const jobNumber = fields.id.trim()

    return {
      ...(!editing && { status: 'New', requestId, customerVersion: customer?.editVersion }),
      ...fields,
      products: productPayload(products, fields.requestType === 'Warranty'),
      id: jobNumber,
      customer: customer?.customer ?? '',
      department: fields.department.trim(),
      name: fields.name.trim(),
      issue: fields.issue?.trim() ?? editing?.issue ?? '',
      date,
      promisedAt,
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (saving.current || locked) return
    const form = event.currentTarget
    const data = ticketData(form)
    if (!data || (canApprove && agreement.waiting)) return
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
      <form ref={form} onSubmit={submit} onChangeCapture={editing || locked ? undefined : event => {
        if (!event.target.closest('.ticket-customer-search')) agreement.reset()
      }}>
        <div className="ticket-fields">
          <section className="ticket-section" inert={locked} aria-labelledby="called-title">
            <h3 className="full" id="called-title"><PhoneCall size={18} /> Request received</h3>
            <TicketDateTime date={initialDay} time={initialTime} />
          </section>

          <section inert={locked} className={editing ? 'ticket-section' : 'ticket-section new-ticket-customer'}>
            <h3 className="full"><ContactRound size={18} /> Customer details</h3>
            {!editing && <TicketCustomerSearch onSelect={selectCustomer} />}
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
              Address details
              <textarea name="address" defaultValue={customer?.address ?? ''} rows="2" autoComplete="street-address" />
            </label>
          </section>

          <section className="ticket-section" inert={locked}>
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

          <PromisedDateTime value={editing?.promisedAt} locked={locked} />
          <section className="ticket-section" inert={locked} aria-label="Ticket amounts">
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
            <TicketAgreement
              agreement={agreement}
              email={email}
              ticketData={form => saving.current ? null : ticketData(form)}
            />
          )}
        </div>
        <div className="ticket-footer">
          <button type="button" onClick={close}>{agreement.created ? 'Close' : 'Cancel'}</button>
          <button className="primary" type="submit" disabled={locked || (canApprove && agreement.waiting)}>
            <Check size={17} /> {editing ? 'Save changes' : 'Create ticket'}
          </button>
        </div>
      </form>
      {canApprove && agreement.device && (
        <DeviceReview
          review={agreement.device.review}
          onSubmit={agreement.device.submit}
          close={() => agreement.reset('Acknowledgement cancelled.')}
        />
      )}
    </dialog>
  )
}
