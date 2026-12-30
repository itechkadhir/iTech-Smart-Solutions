import { useLayoutEffect, useRef, useState } from 'react'
import { DeviceDialog } from './signing/DeviceReview.jsx'
import SignaturePad from './signing/SignaturePad.jsx'
import { ticketMark } from './signing/ticketMark.js'
import {
  Box, CalendarDays, Check, ClipboardList, ContactRound, Download, Eye, FilePenLine,
  FilePlus2, IndianRupee, Plus, Printer, Trash2, X,
} from 'lucide-react'
import { useUnloadWarning } from './useDiscardGuard.js'
import QuotationHistory from './QuotationHistory.jsx'
import { TicketSearch, ticketFields } from './QuotationLinks.jsx'
import CustomerLookup from './CustomerMatches.jsx'
import ProductSearch from './ProductSearch.jsx'
import { request, useRead } from './useRecords.js'
import { taxRateLabel } from './reportAmounts.js'
import { selectTax } from './reportPricing.js'
import { newItem, newQuotation, productAmounts, quoteTotals } from './quotation.js'
import { priceRevision } from '../../shared/quotationPricing.mjs'
import { quotationOutput } from './quotationOutput.js'
import './NewTicket.css'
import './TicketCreate.css'
import './Quotation.css'

const customerFields = [
  ['name', 'Customer name'], ['contact', 'Contact person'], ['address', 'Address'],
  ['mobile', 'Mobile'], ['email', 'Email'], ['gst', 'GSTIN'],
]
const linkedFields = [
  ['name', 'Customer name'], ['contact', 'Contact person'], ['mobile', 'Contact number'],
  ['email', 'Email ID'], ['address', 'Address'], ['gst', 'GSTIN'],
]

function QuotationEditor({ editing, busy, onClose, children }) {
  const dialog = useRef(null)
  const Icon = editing ? FilePenLine : FilePlus2
  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    modal.querySelector('.quote-ticket-search input, .ticket-customer-lookup input')?.focus({ preventScroll: true })
    return () => modal.close()
  }, [])

  return (
    <dialog className="new-ticket ticket-create quotation-editor" ref={dialog}
      aria-labelledby="quotation-title" onCancel={event => { event.preventDefault(); onClose() }}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><Icon size={22} /></span>
        <h2 id="quotation-title">{editing ? 'Edit Quotation' : 'New Quotation'}</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={onClose}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  )
}

function Authorization({ draft, change }) {
  const [open, setOpen] = useState(false)
  const [sealed, setSealed] = useState(true)
  const [error, setError] = useState('')
  const strokes = useRef([])
  function close() {
    strokes.current = []
    setError('')
    setOpen(false)
  }
  function confirm() {
    if (!strokes.current.length) return setError('Draw your signature first.')
    change({ signature: { strokes: strokes.current, sealed } })
    close()
  }
  if (draft.signature) return <div className="full">
    <img width="100" alt="Authorized signature" src={ticketMark(draft.signature)} />
    <button type="button" onClick={() => change({ signature: null })}>Clear signature</button>
  </div>
  return <>
    <button type="button" className="secondary" disabled={!draft.signer.trim()}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>Sign on Device</button>
    {open && <DeviceDialog title="Authorized signature" close={close}>
      <div className="engineer-pad">
        <strong>{draft.signer} · {draft.number}</strong>
        <SignaturePad strokes={strokes} label="Authorized signature" />
        <label className="ticket-seal-choice">
          <input type="checkbox" checked={sealed} onChange={event => setSealed(event.target.checked)} />
          Add company seal to this signature
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="button" className="primary" onClick={confirm}>Confirm signature</button>
        </div>
      </div>
    </DeviceDialog>}
  </>
}

function Product({ item, index, products, update, remove }) {
  const amounts = productAmounts(item)
  const gross = item.inclusiveAmount ?? (amounts && item.price ? (amounts.gross / 100).toFixed(2) : '')

  function changePricing(patch) {
    const next = { ...item, ...patch }
    if (next.inclusiveAmount !== undefined) next.price = productAmounts(next)?.price ?? ''
    update(next)
  }
  function tax(key) {
    return (
      <label>{taxRateLabel(key, item[key])}
        <select aria-label={key.toUpperCase()} value={item[key]} disabled={!!item.igst || item[key === 'sgst' ? 'cgst' : 'sgst'] === 18}
          onChange={e => changePricing(selectTax(item, key, Number(e.target.value)))}>
          <option value="0">None</option>
          <option value="9">9%</option>
          <option value="18">18%</option>
        </select>
      </label>
    )
  }
  return (
    <div className="quote-item" role="group" aria-label={'Product ' + (index + 1)}>
      {remove && <div className="line full">
        <strong>Product {index + 1}</strong>
        <button type="button" aria-label={'Remove product ' + (index + 1)} onClick={remove}>
          <Trash2 size={17} />
        </button>
      </div>}
      <div className="quote-description full">
        <label>Brand Name
          <input maxLength={255} value={item.brand ?? ''} onChange={e => update({ brand: e.target.value })} />
        </label>
        <ProductSearch label="Product name" allowCustom required options={products} value={item.name}
          onChange={(name, product) => update({ name, brand: item.brand || product?.brand || '', hsn: product?.hsn ?? '' })} />
        <label className={item.hsn ? '' : 'full'}>Description<input aria-label="Description" placeholder="Description or specification" maxLength={1000}
          value={item.description} onChange={e => update({ description: e.target.value })} /></label>
        {item.hsn && <label>HSN Code<input value={item.hsn} readOnly /></label>}
      </div>
      <label>Qty<input type="number" required min="1" step="1" value={item.quantity}
        onChange={e => changePricing({ quantity: e.target.value })} /></label>
      <label>Unit price{item.inclusive && ' incl. tax'} (₹)<input inputMode="decimal" required placeholder="0.00" value={item.price}
        onChange={e => update({ price: e.target.value, inclusiveAmount: undefined })} /></label>
      {tax('sgst')}
      {tax('cgst')}
      <label>{taxRateLabel('igst', item.igst)}
        <select aria-label="IGST" value={item.igst || 0}
          onChange={e => changePricing(e.target.value === '18'
            ? { igst: 18, sgst: 0, cgst: 0 }
            : { igst: 0, sgst: 9, cgst: 9 })}>
          <option value="0">None</option>
          <option value="18">18%</option>
        </select>
      </label>
      <div className="full line quote-amount">
        <label htmlFor={'amount-' + item.id}>Amount incl. tax (₹)</label>
        <input id={'amount-' + item.id} inputMode="decimal" placeholder="0.00" value={gross}
          onFocus={event => event.target.select()}
          onChange={event => {
            const value = event.target.value
            changePricing({ inclusiveAmount: value || undefined, inclusive: false, price: '' })
          }} />
      </div>
    </div>
  )
}

export function revisionDraft(quote, link) {
  return {
    ...quote, number: (quote.series || quote.number) + '-R' + ((quote.issue ?? 0) + 1),
    linkedNumber: link.id, ticketKey: link.ticketKey, signature: undefined, emailedAt: undefined,
    response: undefined, respondedAt: undefined,
  }
}

export default function Quotation({ active, ticket, onClose, source, target }) {
  const [draft, setDraft] = useState(() => source ? {
    ...source.quote,
    ...(target === 'add' && { items: [...source.quote.items, newItem()] }),
  } : ticket ? {
    ...newQuotation(),
    ...ticketFields(ticket),
  } : null)
  const [customer, setCustomer] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [revision, setRevision] = useState(source?.revision ?? 0)
  const [revise, setRevise] = useState(Boolean(source?.revise))
  const [original, setOriginal] = useState(source?.quote ?? null)
  const [dirty, setDirty] = useState(target === 'add')
  const [notice, setNotice] = useState('')
  const [autofilled, setAutofilled] = useState(Boolean(ticket))
  const catalog = useRead('/products?view=quotation', { enabled: active && Boolean(draft) })
  useUnloadWarning(Boolean(draft && dirty))
  useLayoutEffect(() => {
    if (target == null) return
    const index = target === 'add' ? source.quote.items.length : target
    const input = document.querySelectorAll('.quotation-editor .quote-item .product-search input')[index]
    input?.focus()
    input?.scrollIntoView({ block: 'center' })
  }, [source, target])
  if (!active) return null
  const totals = draft && quoteTotals(draft)
  const editing = revision > 0 || draft?.id.startsWith('legacy-')

  function change(patch) {
    if (customerFields.some(([key]) => key in patch)) setAutofilled(false)
    setError('')
    setNotice('')
    setDirty(true)
    setDraft(previous => {
      const next = { ...previous, signature: undefined, ...patch }
      return 'items' in patch || 'discount' in patch ? priceRevision(next, original) : next
    })
  }

  function unlink(id = draft.ticketId) {
    return { ticketId: '', ticketDate: undefined, ticketCustomer: undefined,
      ticketKey: undefined, linkedNumber: undefined,
      reference: draft.reference === id ? '' : draft.reference }
  }

  function selectTicket(row, previousId) {
    if (!row) {
      change(unlink(previousId))
      setAutofilled(false)
      return
    }
    if (customerFields.some(([key]) => draft[key] && draft[key] !== row[key]) &&
        !window.confirm('Replace the quotation customer details with those from this ticket?')) return
    setCustomer(null)
    change(ticketFields(row, draft.reference))
    setAutofilled(true)
  }

  function openQuote(quote, version, link, revising = false) {
    setRevise(revising)
    const editable = { ...quote }
    if (link) {
      editable.linkedNumber = link.id
      editable.ticketKey = link.ticketKey
      editable.ticketDate ??= link.ticketDate
    }
    if (version === 0 && quote.id.startsWith('legacy-')) {
      editable.items = quote.items.map(item => ({ ...item, id: crypto.randomUUID() }))
    }
    setOriginal(quote)
    setDraft(revising ? revisionDraft(quote, link) : editable)
    setRevision(version)
    setCustomer(null)
    setAutofilled(false)
    setDirty(false)
    setError('')
    setNotice('')
  }

  function closeEditor() {
    if (busy || (dirty && !window.confirm('Discard unsaved changes to this quotation?'))) return
    if (ticket || source) onClose()
    else {
      setDraft(null)
      setOriginal(null)
    }
  }

  function field(key, label, options = {}) {
    return (
      <label key={key} className={'quote-' + key}>{label}
        <input value={draft[key]} onChange={e => change({ [key]: e.target.value })} {...options} />
      </label>
    )
  }

  function addressDetails() {
    return (
      <section className={'ticket-section new-ticket-customer' + (draft.ticketId ? ' quote-linked-address' : '')}>
        <h3 className="full"><ContactRound size={18} /> Address details
          {autofilled && <span className="quote-filled"><Check size={15} />Filled from ticket</span>}
        </h3>
        <CustomerLookup key={draft.ticketId || draft.id} customer={customer} onSelect={record => {
          const detach = draft.ticketId && record?.customer !== draft.ticketCustomer
          if (detach && !window.confirm('Unlink this ticket and change the customer?')) return
          setCustomer(record)
          change({ ...(detach && unlink()), ...Object.fromEntries(customerFields.map(([key]) => [key, record?.[key] ?? ''])) })
        }} />
        {(draft.ticketId ? linkedFields : customerFields).map(([key, label]) => field(key, label, {
          required: key === 'name', type: key === 'email' ? 'email' : 'text',
        }))}
      </section>
    )
  }

  async function output(event) {
    event.preventDefault()
    const action = event.nativeEvent.submitter?.value
    if (!action || busy || totals.error) return
    if (![draft.name, draft.number, ...draft.items.map(item => item.name)].every(text => text.trim())) {
      setError('Enter the customer name, quotation number and each product name.')
      return
    }
    if (action === 'save') {
      setBusy(true)
      setError('')
      setNotice('')
      try {
        await request('/quotations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quote: draft, revision, revise }),
        })
        if (ticket || source) return onClose(draft.number)
        setDraft(null)
        setOriginal(null)
        setRefresh(value => value + 1)
        setDirty(false)
        setNotice('Quotation ' + draft.number + ' saved.')
        window.scrollTo(0, 0)
      } catch (reason) {
        setError(reason.message)
      } finally {
        setBusy(false)
      }
      return
    }
    setBusy(true)
    setError('')
    try {
      await quotationOutput(action, draft, totals)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!ticket && !source && <QuotationHistory key={refresh} onOpen={openQuote} onNew={() => openQuote(newQuotation(), 0)} notice={notice} onNotice={setNotice} />}
      {draft && <div className="tickets">
        <QuotationEditor editing={editing} busy={busy} onClose={closeEditor}>
          <form className="quotation" onSubmit={output}
            onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault() }}>
            <div className="ticket-fields" inert={busy}>
              <section className="ticket-section quote-dates">
                <h3 className="full"><CalendarDays size={18} /> Quotation details</h3>
                <TicketSearch draft={draft} select={selectTicket} />
                {field('number', 'Quotation no.', { required: true, maxLength: 80, readOnly: revise || Boolean(draft.series) })}
                {field('date', 'Quotation date', { type: 'date', required: true })}
                {field('valid', 'Valid until', { type: 'date', min: draft.date, required: true })}
              </section>
              {draft.ticketId && addressDetails()}
              <div className="create-body">
                <div className="create-column">
                  {!draft.ticketId && addressDetails()}
                  <section className="ticket-section ticket-request">
                    <h3 className="full"><ClipboardList size={18} /> Subject &amp; reference</h3>
                    {field('subject', 'Subject')}
                    {field('reference', 'Reference')}
                  </section>
                  <section className="ticket-section">
                    <h3 className="full"><FilePenLine size={18} /> Authorization</h3>
                    {field('signer', 'Authorized signatory')}
                    <Authorization draft={draft} change={change} />
                    {draft.signature && <p className="full">Editing the quotation clears this signature and seal.</p>}
                  </section>
                </div>
                <div className="create-column">
                  <section className="ticket-section product-details">
                    <div className="line">
                      <h3><Box size={18} /> Product details</h3>
                      <button type="button" className="secondary" onClick={() => change({ items: [...draft.items, newItem()] })}>
                        <Plus size={17} /> Add Product
                      </button>
                    </div>
                    {catalog.error && <div role="alert">Catalog unavailable. Enter a name or <button type="button" onClick={catalog.retry}>Retry</button></div>}
                    {draft.items.map((item, index) => (
                      <Product key={item.id} item={item} index={index} products={catalog.data?.products ?? []}
                        update={patch => change({ items: draft.items.map(row => row === item ? { ...item, ...patch } : row) })}
                        remove={draft.items.length > 1 ? () => change({ items: draft.items.filter(row => row !== item) }) : undefined} />
                    ))}
                  </section>
                  <section className="ticket-section quote-calc">
                    <h3 className="full"><IndianRupee size={18} /> Amount details</h3>
                    <div>
                      {field('discount', 'Discount (₹)', { inputMode: 'decimal', placeholder: '0.00' })}
                      <p>Unit prices exclude tax unless marked inclusive. Discount applies before tax.</p>
                    </div>
                    {totals.error ? <p role="alert">{totals.error}</p> : (
                      <div className="quote-summary" aria-live="polite">
                        {totals.summary.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
                      </div>
                    )}
                    {totals.words && <p className="full quote-words">{totals.words}</p>}
                  </section>
                </div>
              </div>
            </div>
            <div className="ticket-footer">
              {error && <p role="alert">{error}</p>}
              <div className="quote-outputs">
                <button className="secondary" value="preview" disabled={busy}><Eye size={17} /> Preview PDF</button>
                <button className="secondary" value="print" disabled={busy}><Printer size={17} /> Print</button>
                <button className="secondary" value="download" disabled={busy}><Download size={17} /> Export PDF</button>
              </div>
              <button type="button" disabled={busy} onClick={closeEditor}>Cancel</button>
              <button className="primary" value="save" disabled={busy || (revision > 0 && !dirty)}>
                <Check size={17} /> Save Quotation
              </button>
            </div>
          </form>
        </QuotationEditor>
      </div>}
    </>
  )
}
