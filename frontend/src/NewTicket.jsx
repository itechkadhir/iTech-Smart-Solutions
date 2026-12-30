import { useRead } from './useRecords.js'
import { amcTypes, ticketSuffix } from '../../shared/recordOptions.mjs'
import { CircleCheck, CircleAlert, Laptop, MessageSquare, Search, ShieldCheck } from 'lucide-react'
import CustomerLookup from './CustomerMatches.jsx'
import { useDiscardGuard } from './useDiscardGuard.js'
import ChoicePicker from './ChoicePicker'
import OptionPopup from './OptionPopup.jsx'
import { Fragment, useEffect, useRef, useState } from 'react'
import { CalendarDays, Check, ClipboardList, ContactRound, Pencil, PhoneCall, TicketPlus, X } from 'lucide-react'
import {
  departmentOptions,
  onCallRequest,
  requestLabel,
  serviceLabel,
  serviceRequests,
  ticketRequests,
  ticketAmountFields,
  ticketAmountPattern,
} from '../../shared/recordOptions.mjs'
import './NewTicket.css'
import './TicketCreate.css'
import DeviceReview from './signing/DeviceReview.jsx'
import TicketAgreement, { useTicketAgreement } from './signing/TicketAgreement.jsx'
import TicketDateTime from './TicketDateTime.jsx'
import AmcRegistration from './AmcRegistration.jsx'
import AmcContract from './AmcContract.jsx'
import ProductDetails, { initialProducts, productPayload } from './ProductDetails.jsx'

const departments = departmentOptions.map(value => ({ value, label: value }))

function DepartmentPicker({ department, onChange }) {
  return (
    <OptionPopup
      label="Department"
      name="department"
      value={department}
      placeholder="Select department"
      options={departments}
      onChange={onChange}
      clearable
    />
  )
}

function RequestOptions({ label, name, options, value, onChange, format = option => option }) {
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
            {format(option)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function WarrantyFields({ invoice, setInvoice, products, setProducts }) {
  const line = products[0]
  const many = products.length > 1 || Number(line.quantity) > 1
  function field(label, key) {
    return (
      <label>{label}
        <input value={line[key]} maxLength={255} onChange={event => setProducts([{
          ...line, [key]: event.target.value,
          ...(key === 'product' && { productId: null, historical: false }),
        }])} />
      </label>
    )
  }
  return (
    <>
      <section className="ticket-section warranty-details">
        <h3 className="full"><ShieldCheck /> Warranty details <small>Optional</small></h3>
        <label>Invoice date<input type="date" name="invoiceDate" value={invoice.date}
          onChange={event => setInvoice({ ...invoice, date: event.target.value })} /></label>
        <label>Invoice number<input name="invoiceNumber" maxLength={100} value={invoice.number}
          onChange={event => setInvoice({ ...invoice, number: event.target.value })} /></label>
        {!many && <>
          {field('Brand', 'brand')}
          {field('Product name', 'product')}
          {field('Model number', 'model')}
          {field('Serial number', 'serials')}
        </>}
      </section>
      {many && <ProductDetails manual visible showSerials lines={products} setLines={setProducts} />}
    </>
  )
}

function AmcFields({ customer, editing, markChanged, onRegister }) {
  const [mode, setMode] = useState(editing?.requestType === 'AMC' ? editing.amcType ?? '' : 'New AMC')
  const [number, setNumber] = useState(editing?.amcNumber || '')
  const [expiry, setExpiry] = useState(editing?.amcExpiry || '')
  const [linked, setLinked] = useState(Boolean(editing?.amcLinked))
  const [searching, setSearching] = useState(false)
  const numberOptional = !mode || mode === 'New AMC'
  const lookup = searching && !numberOptional && Boolean(number.trim() && customer)
  const { data, error } = useRead('/amc-references', {
    enabled: lookup, params: { customer, term: number.trim() }, delay: 200,
  })
  const expired = expiry && expiry < localTimestamp()[0]
  return (
    <section className="ticket-section amc-details">
      <h3 className="full"><Laptop /> AMC details</h3>
      <RequestOptions label="AMC type" name="amcType" options={amcTypes} value={mode}
        onChange={next => {
          if (mode) {
            setNumber('')
            setExpiry('')
          }
          setMode(next)
          setLinked(false)
          setSearching(false)
        }} />
      {!editing && (
        <button type="button" className="full secondary" aria-haspopup="dialog"
          onClick={event => onRegister(event.currentTarget.form)}>
          <ClipboardList size={17} /> {mode === 'New AMC' ? 'AMC Registration' : 'Open ' + mode}
        </button>
      )}
      <label className="full amc-number">
        {numberOptional ? 'AMC number (optional)' : mode === 'AMC Renewal' ? 'Previous AMC number' : 'Search AMC number'}
        {editing && !numberOptional && <Search size={16} aria-hidden="true" />}
        <input name="amcNumber" type="search" autoComplete="off" maxLength={100}
          required={!numberOptional} pattern={numberOptional ? undefined : '.*\\S.*'} value={number}
          placeholder={numberOptional ? 'Enter if assigned' : 'Search or enter AMC number'}
          onChange={event => { setSearching(true); setNumber(event.target.value); setExpiry(''); setLinked(false) }} />
      </label>
      {lookup && <div className="full amc-results" aria-live="polite">
        {error || (!data ? 'Searching…' : !data.length ? 'No saved match for this customer. Verify the number before saving.' :
          data.map(item => <button type="button" className="secondary" key={item.amcNumber}
            onClick={() => {
              markChanged()
              setNumber(item.amcNumber)
              setExpiry(item.amcExpiry || '')
              setLinked(Boolean(item.amcLinked))
              setSearching(false)
            }}>{item.amcNumber} · {item.amcExpiry || 'No expiry recorded'}</button>))}
      </div>}
      <label className="amc-date">{mode === 'AMC Renewal' ? 'Previous expiry date' : 'Expiry date'}
        <input type="date" name="amcExpiry" value={expiry} readOnly={linked}
          title={linked ? 'Update the expiry date in Edit AMC.' : undefined}
          onChange={event => setExpiry(event.target.value)} />
      </label>
      {expiry && <strong className="amc-expiry" role="status">
        {editing && (expired ? <CircleAlert size={18} /> : <CircleCheck size={18} />)}
        {expired ? 'Expired' : 'Within expiry date'}
      </strong>}
    </section>
  )
}

function RequestFields({ children, editing, products, setProducts, request, setRequest, customer, markChanged, onRegister }) {
  const drafts = useRef(new Map())
  const [department, setDepartment] = useState('')

  function changeDepartment(next) {
    if (next === department) return
    markChanged()
    setDepartment(next)
    if (!department) return
    const clearNames = rows => rows.map(row => ({ ...row, product: '', productId: null }))
    if (request === onCallRequest) setProducts(clearNames(products))
    else if (drafts.current.has(onCallRequest)) {
      drafts.current.set(onCallRequest, clearNames(drafts.current.get(onCallRequest)))
    }
  }

  const [invoice, setInvoice] = useState({ date: editing?.invoiceDate ?? '', number: editing?.invoiceNumber ?? '' })
  const [issues, setIssues] = useState({ [editing?.requestType]: editing?.issue ?? '' })
  const isService = requestLabel(request) === 'Service'
  const requirement = request === 'Product sales' || request === 'Project'
  const showDetails = Boolean(request && request !== 'Service')
  const inlineRequirement = editing && requirement
  const issueFields = (
    <>
      <h3 className="full"><MessageSquare /><label htmlFor="ticket-issue">
        {requirement ? 'Customer Requirement' : 'Problem Reported By Customer'}
      </label></h3>
      <textarea id="ticket-issue" className="full" name="issue" rows={requirement ? 9 : 3}
        maxLength={12000} value={issues[request] ?? ''}
        onChange={event => setIssues({ ...issues, [request]: event.target.value })} />
    </>
  )
  function changeRequest(next) {
    drafts.current.set(request, products)
    setProducts(drafts.current.get(next) ?? initialProducts())
    setRequest(next)
  }
  return (
    <>
      <section className="ticket-section ticket-request">
        <h3 className="full"><ClipboardList size={18} /> Request details</h3>
        {!editing && <DepartmentPicker department={department} onChange={changeDepartment} />}
        {children}
        <label className="full">Request type
          <select name="requestType" value={requestLabel(request)} onChange={event => {
            const type = event.target.value
            changeRequest(type === 'Sales' ? 'Product sales' : type)
          }}>
            <option value="" disabled>Select request type</option>
            {ticketRequests.map(type => <option key={type}>{type}</option>)}
          </select>
        </label>
        {isService && <label className="full">Service type
          <select name="serviceType" value={request} onChange={event => changeRequest(event.target.value)}>
            <option value="Service" disabled>Select service type</option>
            {serviceRequests.map(type => <option key={type} value={type}>{serviceLabel(type)}</option>)}
          </select>
        </label>}
        {inlineRequirement && <div className="full ticket-issue-entry requirement">{issueFields}</div>}
      </section>
      {request === 'Warranty' && <WarrantyFields invoice={invoice} setInvoice={setInvoice} products={products} setProducts={setProducts} />}
      <fieldset className="request-variant" hidden={request !== 'AMC'} disabled={request !== 'AMC'}>
        <AmcFields key={customer} customer={customer} editing={editing} markChanged={markChanged} onRegister={onRegister} />
      </fieldset>
      {request === onCallRequest && (
        <ProductDetails manual={!department} department={department} visible onCallEntry showSerials={false} lines={products} setLines={setProducts} />
      )}
      {showDetails && !inlineRequirement && (
        <section className={'ticket-section ticket-issue-entry' + (requirement ? ' requirement' : '')}>
          {issueFields}
        </section>
      )}
    </>
  )
}

function localTimestamp(now = new Date()) {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16).split('T')
}

function RequestedDateTime({ value }) {
  const [[day, time], setPromise] = useState(() =>
    value ? localTimestamp(new Date(value)) : ['', ''],
  )

  return (
    <>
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
    </>
  )
}

export default function NewTicket({
  onSave,
  editing,
  onClose,
}) {
  const dialog = useRef(null)
  const [submissionId] = useState(() => editing ? undefined : crypto.randomUUID())
  const [registration, setRegistration] = useState(null)
  const [registered, setRegistered] = useState(null)
  const { close, finish, markChanged } = useDiscardGuard(onClose, registered ? false : undefined)
  const [products, setProducts] = useState(() => initialProducts(editing))
  const [priority, setPriority] = useState(editing?.priority ?? 'Normal')
  const [[initialDay, initialTime]] = useState(() => localTimestamp(editing?.date))
  const [customer, setCustomer] = useState(editing)
  const [profileRevision, setProfileRevision] = useState(0)
  const [customerType, setCustomerType] = useState(customer?.type ?? 'Company')
  const [gst, setGst] = useState(customer?.gst ?? '')
  const [request, setRequest] = useState(editing?.requestType ?? '')
  const { data: numbering } = useRead('/ticket-number', { enabled: !editing })
  const showCharges = !request || request === 'Service' || request === onCallRequest
  const canSign = !editing && request === onCallRequest
  const agreement = useTicketAgreement()
  const ready = Boolean(request && request !== 'Service')
  const canSubmit = ready && !(canSign && agreement.waiting)
  const [email, setEmail] = useState(customer?.email ?? '')
  const Icon = editing ? Pencil : TicketPlus
  const PriorityPicker = editing ? ChoicePicker : OptionPopup

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  function selectCustomer(record) {
    markChanged()
    agreement.reset()
    agreement.setAlternate(null)
    setCustomer(record)
    setProfileRevision(value => value + 1)
    setCustomerType(record?.type ?? 'Company')
    setGst(record?.gst ?? '')
    setEmail(record?.email ?? '')
  }

  function ticketData(form) {
    const submitted = new FormData(form)
    submitted.delete('serviceType')
    submitted.set('requestType', request)
    const data = Object.fromEntries(submitted)
    const { day, time, promisedDay, promisedTime, ...fields } = data
    const jobNumber = fields.id.trim()

    return {
      ...(editing ? { editVersion: editing.editVersion } : { status: 'Pending' }),
      ...fields,
      products: productPayload(products),
      id: jobNumber,
      customer: customer?.customer ?? '',
      department: fields.department.trim(),
      name: fields.name.trim(),
      issue: fields.issue ?? '',
      date: new Date((day || initialDay) + 'T' + (time || initialTime)),
      promisedAt: promisedDay && promisedTime ? new Date(promisedDay + 'T' + promisedTime) : null,
    }
  }

  async function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = ticketData(form)
    if (!canSubmit) return
    const proof = canSign && agreement.proof
    if (proof && !agreement.matches(data)) {
      agreement.reset()
      return
    }

    function duplicate() {
      if (!form.isConnected || form.elements.namedItem('id').value.trim() !== data.id) return
      form.elements.namedItem('id').setCustomValidity('This ticket number is already in use.')
      form.reportValidity()
    }

    // Keep submission metadata out of the draft reviewed for signing.
    if (!editing) data.submissionId = submissionId
    if (await onSave(proof ? { ...data, agreement: proof } : data, duplicate)) finish()
  }

  const jobNumber = (
    <label>
      Ticket Number
      <input
        name="id"
        defaultValue={editing?.id}
        placeholder={editing?.id || (ready && numbering ? numbering.prefix + ticketSuffix(request) : 'Generated automatically')}
        autoComplete="off"
        onInput={event => event.target.setCustomValidity('')}
      />
    </label>
  )
  const address = (
    <section className="ticket-section new-ticket-customer">
      <h3 className="full"><ContactRound size={18} /> Address details</h3>
      {!editing && <CustomerLookup customer={customer} onSelect={selectCustomer} onCallEntry={canSign} compactSearch />}
      <label>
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
      <Fragment key={profileRevision}>
        <label>
          {editing && customerType === 'Company' ? 'Company name' : 'Customer name'}
          <input name="name" defaultValue={customer?.name ?? ''} />
        </label>
        <label>
          Contact person
          <input name="contact" defaultValue={customer?.contact ?? ''} />
        </label>
        <label>
          Contact number
          <input name="mobile" defaultValue={customer?.mobile ?? ''} type="tel" autoComplete="tel" />
        </label>
        <label className={customerType === 'Individual' ? 'individual-email' : undefined}>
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
      </Fragment>
    </section>
  )
  const requestDetails = (
    <RequestFields
      customer={customer?.customer || ''}
      onRegister={form => {
        const data = ticketData(form)
        setRegistration({
          ...data, submissionId, day: form.elements.day.value || initialDay, time: form.elements.time.value || initialTime,
          promisedDay: form.elements.promisedDay.value, promisedTime: form.elements.promisedTime.value,
        })
      }}
      markChanged={markChanged}
      request={request}
      setRequest={setRequest}
      editing={editing}
      products={products}
      setProducts={next => {
        markChanged()
        agreement.reset()
        setProducts(next)
      }}
    >
      {editing && (
        <label>
          Department
          <input name="department" defaultValue={editing.department} list="ticket-departments" />
          <datalist id="ticket-departments">
            {departmentOptions.map(value => <option key={value} value={value} />)}
          </datalist>
        </label>
      )}
      <PriorityPicker
        label="Priority"
        name="priority"
        value={priority}
        onChange={value => { markChanged(); setPriority(value) }}
        options={['Normal', 'High'].map(value => ({ value, label: value }))}
      />
    </RequestFields>
  )
  const amounts = (
    <>
      {ticketAmountFields.map(([name, label]) => (
        <label key={name}>
          {label}
          <input
            name={name}
            disabled={!showCharges}
            inputMode="decimal"
            placeholder="0.00"
            pattern={ticketAmountPattern.source}
            title="Enter a non-negative amount with up to 10 digits and 2 decimal places."
            defaultValue={editing?.requestType === onCallRequest ? editing[name] ?? '' : ''}
          />
        </label>
      ))}
    </>
  )

  if (registered) return <AmcContract {...registered} onClose={finish} />
  return (
    <dialog className="new-ticket ticket-create ticket-editor"
      data-compact-ticket={editing ? 'edit' : request === onCallRequest ? 'new' : undefined}
      ref={dialog} aria-labelledby="new-title" onCancel={close}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><Icon size={22} /></span>
        <h2 id="new-title">{editing ? 'Edit Ticket' : 'New Ticket'}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form
        onSubmit={submit}
        onChangeCapture={event => {
          if (!event.target.closest('.ticket-customer-lookup')) markChanged()
          if (!editing && !event.target.closest('.ticket-customer-lookup')) agreement.reset()
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.target.type === 'search') event.preventDefault()
        }}
      >
        <div className="ticket-fields">
          <section className="ticket-section" aria-labelledby="called-title">
            <h3 className="full" id="called-title"><PhoneCall size={18} /> Call received</h3>
            <TicketDateTime date={initialDay} time={initialTime} />
            {jobNumber}
          </section>

          <div className="create-body">
            <div className="create-column">
              {address}
              <section className="ticket-section ticket-schedule">
                <h3 className="full"><CalendarDays size={18} /> {showCharges ? 'Schedule & charges' : 'Schedule'}</h3>
                <RequestedDateTime value={editing?.promisedAt} />
                <div className="ticket-charge-inputs" hidden={!showCharges}>{amounts}</div>
              </section>
            </div>
            <div className="create-column">{requestDetails}</div>
          </div>
          {canSign && (
            <TicketAgreement agreement={agreement} email={email} ticketData={ticketData} />
          )}
        </div>
        <div className="ticket-footer">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit" disabled={!canSubmit}>
            <Check size={17} /> {editing ? 'Save changes' : 'Create ticket'}
          </button>
        </div>
      </form>
      {registration && (
        <AmcRegistration ticket={registration} preview={numbering?.prefix && numbering.prefix + ticketSuffix('AMC')}
          onSave={onSave} onSaved={registration.amcType === 'Existing AMC' ? finish : setRegistered} onClose={() => setRegistration(null)} />
      )}
      {agreement.device && (
        <DeviceReview
          review={agreement.device.review}
          onSubmit={agreement.device.submit}
          close={() => agreement.reset('Acknowledgement cancelled.')}
        />
      )}
    </dialog>
  )
}
