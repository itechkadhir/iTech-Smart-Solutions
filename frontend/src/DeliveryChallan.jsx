import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { request, useRead } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { DeviceDialog } from './signing/DeviceReview.jsx'
import SignaturePad from './signing/SignaturePad.jsx'
import { ticketMark } from './signing/ticketMark.js'
import { currency } from './reportAmounts.js'
import './ServiceReport.css'

const roles = { receiver: 'Receiver', delivery: 'Delivery person' }
const dialog = { icon: FileText, className: 'service-report delivery-challan' }
const blank = { brand: '', description: '', serial: '', quantity: '1', hsn: '', rate: '', accessories: '' }

function initialDraft(d) {
  if (d.number) return d
  const now = new Date(Date.now() + 330 * 60000).toISOString()
  return {
    ...d,
    date: now.slice(0, 10),
    time: now.slice(11, 16),
    items: d.items.length ? d.items : [blank],
  }
}

export default function DeliveryChallan({ id, onClose }) {
  const path = '/tickets/' + encodeURIComponent(id) + '/challan'
  const { data, error, retry } = useRead(path)
  return createPortal(
    <div className="tickets" onCancel={(event) => event.stopPropagation()}>
      {data ? (
        <Editor initial={data} path={path} onClose={onClose} />
      ) : (
        <CustomerDialog {...dialog} title="Delivery Challan" onClose={onClose}>
          <div className="report-editor">
            {error ? (
              <>
                <p role="alert">{error}</p>
                <button onClick={retry}>Retry</button>
              </>
            ) : (
              'Opening challan…'
            )}
          </div>
        </CustomerDialog>
      )}
    </div>,
    document.body,
  )
}

export function Signing({ d, role, busy, error, pdf, close, submit, seal = false }) {
  const [sealed, setSealed] = useState(seal)
  const [consent, setConsent] = useState(false)
  const strokes = useRef([])
  const delivery = role === 'delivery'
  return (
    <DeviceDialog title={roles[role] + ' signature'} close={close}>
      <div className="engineer-pad">
        <strong>
          {d.number} · {delivery ? d.person : d.receiver}
        </strong>
        <a href={pdf} target="_blank" rel="noopener noreferrer">
          Review delivery challan and terms
        </a>
        <SignaturePad label={d.number} strokes={strokes} disabled={busy} />
        {delivery && (
          <label className="ticket-seal-choice">
            <input
              type="checkbox"
              disabled={busy}
              checked={sealed}
              onChange={(e) => setSealed(e.target.checked)}
            />
            Add company seal to this signature
          </label>
        )}
        <label className="ticket-seal-choice">
          <input
            type="checkbox"
            disabled={busy}
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {delivery
            ? 'I confirm the handover as recorded on this challan.'
            : 'I have inspected and received the items subject to the recorded discrepancies and accept the delivery terms.'}
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!consent || busy}
            onClick={() => submit({ action: 'sign', role, consent, sealed, strokes: strokes.current })}
          >
            Confirm signature
          </button>
        </div>
      </div>
    </DeviceDialog>
  )
}

function Editor({ initial, path, onClose }) {
  const [saved, setSaved] = useState(() => ({ ...initial, challan: initialDraft(initial.challan) }))
  const [d, setDraft] = useState(saved.challan)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [role, setRole] = useState('')
  const dirty = d !== saved.challan
  const { close } = useDiscardGuard(onClose, dirty)
  const locked = Boolean(d.deliveryInk || d.receiverInk)
  const final = d.deliveryInk && d.receiverInk
  const ready = d.number && !busy && !dirty
  const pdf = '/api' + path + '/pdf?revision=' + encodeURIComponent(saved.revision)
  const variant = d.sale ? 'New Product' : 'After Service'
  const amount = (item) => Math.round(Number(item.rate) * 100) * Number(item.quantity)
  const total = d.sale && d.items.reduce((sum, item) => sum + amount(item), 0)

  async function submit(change) {
    if (
      busy ||
      (change.action === 'clear' && !window.confirm('Clear this signature to edit the challan?'))
    )
      return
    setBusy(true)
    setError('')
    try {
      const result = await request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, revision: saved.revision }),
      })
      setSaved(result)
      setDraft(result.challan)
      setRole('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  function field(key, label, type = 'text', index) {
    const item = index === undefined ? d : d.items[index]
    const props = {
      value: item[key] ?? '',
        maxLength: key === 'brand' ? 255 : undefined,
      disabled: busy || locked,
      onChange: (event) => {
        const updated = { ...item, [key]: event.target.value }
        setDraft(
          index === undefined
            ? updated
            : { ...d, items: d.items.map((p, i) => (i === index ? updated : p)) },
        )
      },
    }
    return (
      <label className={type === 'area' ? 'report-wide' : ''}>
        {label}
        {type === 'area' ? (
          <textarea rows={2} {...props} />
        ) : (
          <input
            type={type}
            {...props}
            inputMode={key === 'rate' ? 'decimal' : key === 'quantity' ? 'numeric' : undefined}
          />
        )}
      </label>
    )
  }

  return (
    <CustomerDialog {...dialog} title={'Delivery Challan – ' + variant} saving={busy} onClose={close}>
      <div className="report-editor">
        <dl>
          <div>
            <dt>Delivery challan no.</dt>
            <dd>{d.number || 'Assigned on save'}</dd>
          </div>
          <div>
            <dt>Ticket number</dt>
            <dd>{d.ticketId}</dd>
          </div>
          {!d.sale && (
            <>
              <div>
                <dt>Product receipt no.</dt>
                <dd>{d.receipt || '—'}</dd>
              </div>
              <div>
                <dt>Service type</dt>
                <dd>{d.service}</dd>
              </div>
            </>
          )}
        </dl>
        <h3>Delivery details</h3>
        <div className="report-grid">
          {field('date', 'Delivery date', 'date')}
          {field('time', 'Delivery time', 'time')}
          {d.sale && (
            <>
              {field('quotation', 'Quotation no.')}
              {field('order', 'Buyer’s order no.')}
            </>
          )}
          {field('transport', 'Mode of transport')}
          {field('vehicle', 'Vehicle number')}
          {field('eway', 'E-way bill no.')}
        </div>
        <h3>Consignee · {d.customer.name}</h3>
        <div className="report-grid">
          {field('receiver', 'Receiver’s name')}
          {field('receiverPhone', 'Receiver’s contact number', 'tel')}
          {field('address', 'Delivery address', 'area')}
          {field('gst', 'GSTIN')}
          <div>
            Email ID
            <br />
            {d.customer.email || '—'}
          </div>
        </div>
        {d.items.map((p, i) => (
          <section key={i}>
            <h3>Product {i + 1}</h3>
            <div className="report-grid">
              {field('brand', 'Brand Name', 'text', i)}
              {field('description', 'Product description', 'area', i)}
              {field('serial', 'Serial number', 'text', i)}
              {field('quantity', 'Quantity', 'text', i)}
              {d.sale ? (
                <>
                  {field('hsn', 'HSN code', 'text', i)}
                  {field('rate', 'Rate (₹)', 'text', i)}
                  <strong>
                    Amount · {Number.isSafeInteger(amount(p)) ? currency.format(amount(p) / 100) : '—'}
                  </strong>
                </>
              ) : (
                field('accessories', 'Accessories returned', 'area', i)
              )}
              {!locked && d.items.length > 1 && (
                <button
                  disabled={busy}
                  onClick={() => setDraft({ ...d, items: d.items.filter((_, j) => j !== i) })}
                >
                  Remove product {i + 1}
                </button>
              )}
              {!locked && i === d.items.length - 1 && i < 49 && (
                <button disabled={busy} onClick={() => setDraft({ ...d, items: [...d.items, blank] })}>
                  Add product
                </button>
              )}
            </div>
          </section>
        ))}
        <h3>Handover details</h3>
        <div className="report-grid">
          {d.sale ? (
            <>
              <strong>Total · {Number.isSafeInteger(total) ? currency.format(total / 100) : '—'}</strong>
              {field('accessories', 'Accessories supplied', 'area')}
            </>
          ) : (
            <>
              {field('problem', 'Problem reported', 'area')}
              {field('work', 'Work completed', 'area')}
              {field('original', 'Condition at receipt', 'area')}
              {field('payment', 'Payment status')}
            </>
          )}
          {field('condition', d.sale ? 'Physical condition' : 'Condition at handover', 'area')}
          {field('discrepancies', 'Discrepancies (enter None if none)', 'area')}
          {field('person', 'Delivery person’s name')}
          {field('phone', 'Delivery person’s contact number', 'tel')}
        </div>
        <h3>Signatures</h3>
        <a
          href={'/api/challan-terms/' + (d.sale ? 'new' : 'service')}
          target="_blank"
          rel="noopener noreferrer"
        >
          {variant} Delivery Terms and Conditions
        </a>
        <p>
          {final
            ? 'Both signatures saved. This challan is final.'
            : 'Save before signing. The second signature makes this challan final.'}
        </p>
        <div className="report-grid">
          {Object.entries(roles).map(([key, label]) => {
            const ink = d[key + 'Ink']
            return (
              <div key={key}>
                <strong>{label} signature</strong>
                {ink ? (
                  <>
                    <div>
                      <img width="112" src={ticketMark(ink)} alt={label + ' signature'} />
                    </div>
                    <div>
                      {new Date(ink.signedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </div>
                    {!final && (
                      <button disabled={busy} onClick={() => submit({ action: 'clear', role: key })}>
                        Clear signature
                      </button>
                    )}
                  </>
                ) : (
                  <div>
                    <button
                      className="secondary"
                      disabled={!ready}
                      onClick={() => {
                        setError('')
                        setRole(key)
                      }}
                    >
                      Sign on Device
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="report-actions">
        {!role && error && <span role="alert">{error}</span>}
        <span role="status">
          {busy ? 'Please wait…' : dirty ? 'Unsaved changes' : d.number ? 'Saved' : ''}
        </span>
        <button disabled={!ready} onClick={() => window.open(pdf, '_blank', 'noopener')}>
          Preview / Print
        </button>
        <button disabled={!ready} onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}>
          Export PDF
        </button>
        {!locked && (
          <button
            className="primary"
            disabled={busy || Boolean(d.number && !dirty)}
            onClick={() => submit({ action: 'save', details: d })}
          >
            Save challan
          </button>
        )}
      </div>
      {role && (
        <Signing
          d={d}
          role={role}
          busy={busy}
          error={error}
          pdf={pdf}
          submit={submit}
          close={(event) => {
            if (busy) return event?.preventDefault()
            setRole('')
            setError('')
          }}
        />
      )}
    </CustomerDialog>
  )
}
