import { productDescription } from '../../shared/recordOptions.mjs'
import { useState } from 'react'
import { Box, CalendarDays, Check, ContactRound, Download, Eye, FileText, History, PenLine, Plus, Search, ShoppingCart, Truck, X } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { Signing } from './DeliveryChallan.jsx'
import { ticketMark } from './signing/ticketMark.js'
import { request } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { currency } from './reportAmounts.js'

const blank = () => ({ brand: '', description: '', serial: '', hsn: '', ordered: '1', delivered: 0, quantity: '1', rate: '' })
const amount = item => /^\d{1,10}(\.\d{1,2})?$/.test(item.rate) && /^[1-9]\d{0,5}$/.test(item.quantity)
  ? Math.round(Number(item.rate) * 100) * Number(item.quantity) : NaN
const money = value => Number.isSafeInteger(value) ? currency.format(value / 100) : '—'
const left = p => p.ordered - p.delivered
const remaining = p => left(p) - Number(p.quantity)
const asLine = p => ({ ...p, quantity: String(left(p)), serial: '' })
const roles = { receiver: 'Receiver', delivery: 'Delivery person' }
const labels = ['Product / Model', 'HSN', 'Ordered', 'Delivered', 'Deliver now', 'Remaining', 'Rate (₹)', 'Amount (₹)']

function remainingLines(data, id) {
  const quote = data.quotes.find(q => q.id === id)
  // Progress also contains historical deliveries for removed or superseded products.
  if (id) return (quote?.items ?? []).flatMap(item => {
    const row = data.progress.find(p => p.line === item.line)
    return row && left(row) > 0 ? [row] : []
  })
  return data.progress.filter(p => !p.quoteId && left(p) > 0)
}

function withQuote(d, data, id) {
  const quote = data.quotes.find(q => q.id === id)
  const lines = remainingLines(data, id)
  return { ...d, quoteId: id, quotation: quote?.number || '', quoteVersion: quote?.version || '',
    items: lines.length ? lines.map(asLine) : [blank()] }
}

function start(data) {
  const d = data.challan
  if (d.number) return d
  const now = new Date(Date.now() + 330 * 60000).toISOString()
  return withQuote({ ...d, date: now.slice(0, 10), time: now.slice(11, 16), condition: 'Good',
    transport: 'Company vehicle' }, data, data.quotes.length === 1 ? data.quotes[0].id : '')
}

function currentDraft(d, progress) {
  if (!d.number || d.receiverInk || d.deliveryInk) return d
  let changed = false
  const items = d.items.map(item => {
    const plan = progress.find(p => p.line === item.line)
    if (!plan || plan.delivered === item.delivered) return item
    changed = true
    return { ...item, ordered: plan.ordered, delivered: plan.delivered }
  })
  return changed ? { ...d, items } : d
}

function ProductLines({ items, set, locked, available, progress }) {
  const [pick, setPick] = useState(false)
  const total = items.reduce((n, p) => n + amount(p), 0)
  return <section className="dc-box dc-items">
    <h3><Box />Product details
      {!locked && items.length < 50 && <button type="button" onClick={() => {
        if (available.length) setPick(!pick)
        else set([...items, blank()])
      }}><Plus />Add product</button>}
    </h3>
    {pick && !locked && <select aria-label="Choose product" value="" onChange={e => {
      const source = available.find(p => p.line === e.target.value)
      set([...items, source ? asLine(source) : blank()])
      setPick(false)
    }}>
      <option value="" disabled>Choose product</option>
      {available.map(p => <option key={p.line} value={p.line}>{productDescription(p)} · {left(p)} remaining</option>)}
      <option value="manual">Enter manually</option>
    </select>}
    <div className="dc-item-head">{labels.map(label => <b key={label}>{label}</b>)}</div>
    {items.map((p, i) => {
      const quoted = p.line && !p.line.startsWith('manual-')
      const input = (key, label, fixed = false) => fixed ? <span>{key === 'rate'
        ? Number(p.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : p[key]}</span> :
        <input aria-label={label} disabled={locked} value={p[key] ?? ''} maxLength={key === 'brand' ? 255 : undefined}
          inputMode={key === 'rate' ? 'decimal' : ['ordered','quantity'].includes(key) ? 'numeric' : undefined}
          onChange={e => set(items.map((item, index) => i === index ? { ...item, [key]: e.target.value } : item))} />
      return <div key={i} className="dc-product" role="group" aria-label={'Product ' + (i + 1)}>
        <div className="dc-line">
          {[input('description', labels[0], quoted || p.delivered > 0), input('hsn', 'HSN'), input('ordered', 'Ordered', quoted || p.delivered > 0),
            p.delivered, input('quantity', 'Deliver now'), Number.isFinite(remaining(p)) ? remaining(p) : '—',
            input('rate', 'Rate', quoted), <strong>{money(amount(p))}</strong>].map((element, j) =>
              <div key={labels[j]} data-label={labels[j]}>{element}</div>)}
        </div>
        <div className="dc-serial">
          <label>Brand Name {input('brand', 'Brand Name', Boolean(p.line && progress.find(row => row.line === p.line)?.brand))}</label>
          <label>Serial numbers {input('serial', 'Serial numbers')}</label>
          {remaining(p) < 0 && <span role="alert">Exceeds remaining quantity</span>}
          {!locked && items.length > 1 && <button aria-label={'Remove product ' + (i + 1)}
            onClick={() => set(items.filter((_, j) => i !== j))}><X /></button>}
          {i === items.length - 1 && <strong>Total　{money(total)}</strong>}
        </div>
      </div>
    })}
  </section>
}

export default function ProjectDelivery({ initial, path, history, onClose, readOnly }) {
  const [saved, setSaved] = useState(() => ({ challan: start(initial), revision: initial.revision }))
  const [draft, change] = useState(() => readOnly ? saved.challan : currentDraft(saved.challan, initial.progress))
  const [role, setRole] = useState('')
  const [seal, setSeal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState(null)
  const d = draft
  const dirty = d !== saved.challan
  const guard = useDiscardGuard(onClose, dirty)
  const locked = Boolean(readOnly || busy || d.receiverInk || d.deliveryInk)
  const final = d.receiverInk && d.deliveryInk
  const ready = d.key && !dirty && !busy
  const pdf = '/api' + path + '/pdf?key=' + d.key + '&revision=' + saved.revision
  const patch = changes => { change({ ...d, ...changes }); setError('') }
  const available = remainingLines(initial, d.quoteId).filter(p => !d.items.some(item => item.line === p.line))
  const full = !available.length && d.items.every(p => remaining(p) === 0)
  const quote = initial.quotes.find(q => q.id === d.quoteId)
  const mismatch = d.quoteId && quote?.version !== d.quoteVersion
  const choose = id => {
    if (dirty && !window.confirm('Replace product rows with the selected quotation or manual entry?')) return
    change(withQuote(d, initial, id))
    setSearch(null)
    setError('')
  }
  const field = (key, label, type = 'text') => <label>{label}
    <input type={type} value={d[key]} disabled={locked} onChange={e => patch({ [key]: e.target.value })} />
  </label>
  async function submit(action) {
    if (busy || (action.action === 'clear' && !window.confirm('Clear this signature to edit the challan?'))) return
    setBusy(true)
    setError('')
    try {
      const result = await request(path + (d.key ? '?key=' + d.key : ''), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...action, revision: saved.revision }),
      })
      setSaved(result)
      change(action.action === 'clear' ? currentDraft(result.challan, initial.progress) : result.challan)
      setRole('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }
  const toHistory = () => {
    if (!dirty || window.confirm('Discard unsaved changes?')) history()
  }
  return <CustomerDialog title="Project Delivery Challan" icon={Truck} className="project-dc dc-editor"
    saving={busy} onClose={guard.close} headerActions={<>
      <span className="dc-pill" data-status={final ? 'Signed' : 'Draft'}>{final ? 'Signed' : 'Draft'}</span>
      <button disabled={busy} data-initial-focus onClick={toHistory}><History />History</button></>}>
    <div className="dc-body">
      <div className="dc-box dc-summary">
        <div>Ticket Number<strong>{d.ticketId}</strong></div>
        <div>Project<strong>{d.project}</strong></div>
        <div>Challan No.<strong>{d.number || 'Assigned on save'}</strong></div>
        <label>Delivery date
          <span className="dc-day">
            <span aria-hidden="true">{d.date ? new Date(d.date).toLocaleDateString('en-GB',
              { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : 'Select date'}<CalendarDays size={16} /></span>
            <input type="date" disabled={locked} value={d.date} onChange={e => patch({ date: e.target.value })} />
          </span>
        </label>
      </div>
      <div className="dc-pair">
        <section className="dc-box">
          <h3><ContactRound />Customer details</h3>
          <div className="dc-fields">
            <label>Customer name<input value={d.customer.name} readOnly /></label>
            {field('receiverPhone', 'Contact number', 'tel')}
            {field('address', 'Delivery address')}
          </div>
        </section>
        <section className="dc-box">
          <h3><Truck />Delivery details</h3>
          <div className="dc-fields">
            <div className="dc-quote">
              <label>Linked quotation
                <select value={d.quoteId} disabled={locked} onChange={e => choose(e.target.value)}>
                  <option value="">Manual entry</option>
                  {d.quoteId && !quote && <option value={d.quoteId}>{d.quotation}</option>}
                  {initial.quotes.map(q => <option value={q.id} key={q.id}>{locked && d.quoteId === q.id ? d.quotation : q.number}</option>)}
                </select>
              </label>
              <button aria-label="Search linked quotations" disabled={locked}
                onClick={() => setSearch(search === null ? '' : null)}><Search /></button>
            </div>
            {field('order', 'Order reference')}
            {search !== null && <div className="dc-find">
              <input type="search" aria-label="Quotation search" placeholder="Search by quotation number"
                value={search} onChange={e => setSearch(e.target.value)} />
              {initial.quotes.filter(q => q.number.toLowerCase().includes(search.trim().toLowerCase()))
                .map(q => <button disabled={locked} key={q.id} onClick={() => choose(q.id)}>{q.number}</button>)}
              {!initial.quotes.length && <span>No accepted quotation</span>}
            </div>}
            <label>Delivery type
              <select disabled={locked} value={!dirty && d.deliveryType ? d.deliveryType : full ? 'Full delivery' : 'Partial delivery'}
                onChange={e => {
                  const deliverAll = e.target.value === 'Full delivery'
                  const list = deliverAll ? [...d.items, ...available.map(asLine)] : d.items
                  patch({ items: list.map(p => ({ ...p, quantity: deliverAll ? String(left(p)) : '' })) })
                }}>
                <option>Full delivery</option><option>Partial delivery</option>
              </select>
            </label>
            {field('person', 'Delivery person')}
          </div>
          {mismatch && !final && <p role="alert">The linked quotation changed. Review the current quotation before signing.
            {!locked && <button onClick={() => choose(quote?.id || '')}>Refresh products</button>}</p>}
        </section>
      </div>
      <ProductLines items={d.items} locked={locked} available={available} progress={initial.progress} set={items => patch({ items })} />
      <section className="dc-box">
        <h3><ShoppingCart />Handover details</h3>
        <div className="dc-fields dc-four">
          <label>Transport mode<select disabled={locked} value={d.transport} onChange={e => patch({ transport: e.target.value })}>
            {['Company vehicle', 'Courier', 'Customer pickup', 'Transport agency', 'Other'].map(value => <option key={value}>{value}</option>)}
          </select></label>
          {field('vehicle', 'Vehicle number')}
          {field('condition', 'Physical condition')}
          {field('discrepancies', 'Remarks')}
        </div>
        <details className="dc-extra">
          <summary>Additional details</summary>
          <div className="dc-fields dc-four">
            {field('phone', 'Delivery person contact', 'tel')}{field('time', 'Delivery time', 'time')}
            {field('eway', 'E-way bill number')}{field('accessories', 'Accessories supplied')}
          </div>
        </details>
      </section>
      <section className="dc-box">
        <h3><PenLine />Signatures<a href="/api/challan-terms/new" target="_blank" rel="noopener noreferrer"><FileText size={16} />New Product Terms &amp; Conditions</a></h3>
        <div className="dc-signatures">
          {Object.entries(roles).map(([key, label]) => {
            const ink = d[key + 'Ink']
            const delivery = key === 'delivery'
            return <div key={key}>
              {delivery ? <div><strong>{label}</strong><input aria-label="Delivery signatory" readOnly value={d.person} /></div> : field('receiver', label)}
              {ink ? <>
                <img width="92" src={ticketMark(ink)} alt={label + ' signature'} />
                {!final && !readOnly && <button disabled={busy} onClick={() => submit({ action: 'clear', role: key })}>Clear signature</button>}
              </> : !readOnly && <>
                {delivery && <label><input type="checkbox" checked={seal} onChange={e => setSeal(e.target.checked)} /> Add seal</label>}
                <button disabled={!ready || Boolean(mismatch)} onClick={() => { setRole(key); setError('') }}><PenLine />Sign on Device</button>
              </>}
            </div>
          })}
        </div>
      </section>
    </div>
    <footer className="dc-footer">
      {error && !role ? <span role="alert">{error}</span> :
        <span role="status">{busy ? 'Please wait…' : dirty ? 'Unsaved changes' : d.number ? <><Check /> Saved</> : 'Save before signing'}</span>}
      <button disabled={!ready} onClick={() => window.open(pdf, '_blank', 'noopener')}><Eye />Preview / Print</button>
      <button disabled={!ready} onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}><Download />Export PDF</button>
      {!locked && <button className="dc-primary" disabled={!d.items.length || (d.number && !dirty) || Boolean(mismatch)}
        onClick={() => submit({ action: 'save', details: d })}><Check />Save challan</button>}
    </footer>
    {role && <Signing role={role} d={d} seal={seal} busy={busy} error={error} pdf={pdf} submit={submit}
      close={event => { if (busy) return event?.preventDefault(); setRole(''); setError('') }} />}
  </CustomerDialog>
}
