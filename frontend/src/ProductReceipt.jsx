import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileDown, ShieldCheck } from 'lucide-react'
import WarrantyTerms, { warrantyTitle } from './WarrantyTerms.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import { ReceiptEmail } from './SignedDelivery.jsx'
import { useRead, request } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { DeviceDialog } from './signing/DeviceReview.jsx'
import SignaturePad from './signing/SignaturePad.jsx'
import { ticketMark } from './signing/ticketMark.js'
import './ServiceReport.css'

const dialog = { className: 'service-report product-receipt', title: 'Product Receipt', icon: FileDown }
const fields = [
  ['brand', 'Brand Name', 255],
  ['description', 'Service product description', 3000],
  ['problem', 'Problem reported by customer', 5000],
  ['serial', 'Serial number', 1000],
  ['accessories', 'Accessories received', 1000],
  ['condition', 'Physical condition', 1000],
]
const roles = { customer: 'Customer', engineer: 'Service engineer' }
const receiptDetails = receipt => JSON.stringify({ ...receipt, customerInk: undefined, engineerInk: undefined })
const stamp = date => new Date(date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })

export default function ProductReceipt({ id, onClose, initial }) {
  const path = '/tickets/' + encodeURIComponent(id) + '/receipt'
  const { data = initial, error, retry } = useRead(path, { enabled: !initial })
  return createPortal(
    <div className="tickets" onCancel={event => event.stopPropagation()}>
      {data ? <Editor initial={data} path={path} onClose={onClose} /> :
        <CustomerDialog {...dialog} onClose={onClose}>
          <div className="report-editor">{error ? <><p role="alert">{error}</p><button onClick={retry}>Retry</button></> : 'Opening receipt…'}</div>
        </CustomerDialog>}
    </div>, document.body,
  )
}

function CoverageNotice({ exception }) {
  if (!exception) return null
  return <section>
    <strong style={{ overflowWrap: 'anywhere' }}>{exception.reference}</strong>
    <p>{exception.note}</p>
    <p>{exception.terms}</p>
  </section>
}

function Signing({ role, receipt, pdf, busy, error, submit, close }) {
  const engineer = role === 'engineer'
  const [name, setName] = useState(engineer ? receipt.engineer : receipt.customer.contact)
  const [sealed, setSealed] = useState(false)
  const [consent, setConsent] = useState(false)
  const strokes = useRef([])
  return (
    <DeviceDialog title={roles[role] + ' signature'} close={close}>
      <div className="engineer-pad">
        <strong>{receipt.number} · {receipt.customer.name}</strong>
        {(receipt.customerInk || receipt.engineerInk) && receipt.customer.email &&
          <p>Confirming will automatically email the signed receipt to {receipt.customer.email}.</p>}
        <CoverageNotice exception={receipt.amcException} />
        <a target="_blank" rel="noopener noreferrer" href={pdf}>Review receipt and {receipt.warrantyVersion ? 'warranty' : 'service'} terms{receipt.amcException && ' with AMC exceptions'}</a>
        <label>{roles[role]} name
          <input value={name} readOnly={engineer} maxLength={255} disabled={busy} onChange={event => setName(event.target.value)} />
        </label>
        <SignaturePad label={receipt.number} strokes={strokes} disabled={busy} />
        {engineer && <label className="ticket-seal-choice">
          <input type="checkbox" disabled={busy} checked={sealed} onChange={event => setSealed(event.target.checked)} />
          Add company seal to this signature
        </label>}
        <label className="ticket-seal-choice">
          <input type="checkbox" disabled={busy} checked={consent} onChange={event => setConsent(event.target.checked)} />
          {engineer ? 'I confirm receipt of the listed products and accessories.' : 'I confirm the handover details and accept the Product Receipt Service Terms.'}
          {receipt.amcException && ' I acknowledge the AMC coverage exceptions above.'}
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" disabled={busy} onClick={close}>Cancel</button>
          <button type="button" className="primary" disabled={!consent || !name.trim() || busy}
            onClick={() => submit({ action: 'sign', role, name, consent, sealed, strokes: strokes.current, amcRevision: receipt.amcException?.revision })}>
            {busy ? 'Please wait…' : 'Confirm signature'}</button>
        </div>
      </div>
    </DeviceDialog>
  )
}

function Editor({ initial, path, onClose }) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState(initial.receipt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signer, setSigner] = useState('')
  const { customer, number, createdAt, items, engineer, whatsapp, customerInk, engineerInk } = draft
  const dirty = draft !== saved.receipt
  const ready = number && !dirty && !busy
  const locked = Boolean(customerInk || engineerInk || saved.pendingUntil)
  const final = customerInk && engineerInk
  const { close } = useDiscardGuard(onClose, dirty)
  const pdf = '/api' + path + '/pdf?revision=' + encodeURIComponent(saved.revision)

  useEffect(() => {
    if (!saved.pendingUntil || busy || dirty) return
    const controller = new AbortController()
    let timer
    async function checkSignature() {
      try {
        const state = await request(path, { signal: controller.signal })
        if (controller.signal.aborted) return
        if (state.revision !== saved.revision || !state.pendingUntil) {
          // Keep an in-progress drawing if only the other signer has finished.
          const sameDetails = receiptDetails(state.receipt) === receiptDetails(saved.receipt)
          setSaved(state)
          setDraft(state.receipt)
          setSigner(role => sameDetails && !state.receipt[role + 'Ink'] ? role : '')
          setError('')
          return
        }
      } catch {
        // A temporary connection loss must not discard a pending signature.
      }
      if (!controller.signal.aborted) timer = setTimeout(checkSignature, 5000)
    }
    timer = setTimeout(checkSignature, 5000)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, saved, busy, dirty])

  async function submit(change) {
    if (busy) return
    const email = change.action === 'email'
    const invitation = ['invite','revoke'].includes(change.action)
    if (change.action === 'invite' && saved.signingSetup) return setError(saved.signingSetup)
    if (change.action === 'invite' && !window.confirm('Send the warranty terms and a private 24-hour signing link to ' + customer.email + '?')) return
    if (change.action === 'revoke' && !window.confirm('Cancel the emailed signing link?')) return
    if (email && !window.confirm('Send the signed receipt and terms to ' + customer.email + '?')) return
    if (change.action === 'clear' && !window.confirm('Clear this receipt signature to edit the details?')) return
    setBusy(true)
    setError('')
    try {
      const result = await request(path + (invitation ? '/warranty' : email ? '/email' : ''), {
        method: email || invitation ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, revision: saved.revision }),
      })
      setSaved(result)
      setDraft(result.receipt)
      setSigner('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  function changeItems(next) {
    setDraft({ ...draft, items: next })
  }

  const details = [
    ['Ticket number', draft.ticketId], ['Service type', draft.service],
    [customer.type === 'Company' ? 'Company name' : 'Customer name', customer.name],
    ['Contact person', customer.contact], ['Contact number', customer.mobile],
    ['Email ID', customer.email], ['Address', customer.address],
  ]
  const content = (
      <>
        {number && <p><strong>{number}</strong> · {stamp(createdAt)}</p>}
        <dl>{details.map(([label, value]) => <div key={label} className={label === 'Address' ? 'report-wide' : ''}>
          <dt>{label}</dt><dd>{value || '—'}</dd>
        </div>)}</dl>
        <h3>Receipt details</h3>
        <div className="report-grid">
          <label>WhatsApp number<input type="tel" value={whatsapp} disabled={busy || locked} maxLength={50}
            onChange={event => setDraft({ ...draft, whatsapp: event.target.value })} /></label>
          <label>Service engineer name<input value={engineer} disabled={busy || locked} maxLength={120}
            onChange={event => setDraft({ ...draft, engineer: event.target.value })} /></label>
        </div>
        {items.map((item, i) => (
          <section key={i}>
            <h3>Product {i + 1}</h3>
            <div className="report-grid">
              {fields.map(([key, label, max]) => (
                <label key={key} className={key === 'condition' || key === 'brand' ? 'report-wide' : ''}>{label}
                  {key === 'brand' ? (
                    <input maxLength={max} disabled={busy || locked} value={item.brand ?? ''}
                      onChange={event => changeItems(items.map((other, j) => j === i ? { ...item, brand: event.target.value } : other))} />
                  ) : (
                    <textarea rows={2} maxLength={max} disabled={busy || locked} value={item[key]}
                      onChange={event => changeItems(items.map((other, j) => j === i ? { ...item, [key]: event.target.value } : other))} />
                  )}
                </label>
              ))}
              {!locked && items.length > 1 && <button disabled={busy} onClick={() => changeItems(items.filter((_, j) => j !== i))}>Remove product {i + 1}</button>}
              {!locked && i === items.length - 1 && i < 49 && <button disabled={busy}
                onClick={() => changeItems([...items, Object.fromEntries(fields.map(([key]) => [key, '']))])}>Add product</button>}
            </div>
          </section>
        ))}
        <h3>Signatures</h3>
        <CoverageNotice exception={draft.amcException} />
        {draft.warrantyVersion ? ready && !final ?
          <button onClick={() => { setError(''); setSigner('customer') }}>{warrantyTitle}</button> :
          <a href="/api/warranty-terms" target="_blank" rel="noopener noreferrer">{warrantyTitle}</a> :
          <a href={draft.amcException && number ? pdf : '/api/product-receipt-terms'} target="_blank" rel="noopener noreferrer">
            Product Receipt Service Terms{draft.amcException && (number ? ' with AMC exceptions' : ' (subject to the exceptions above)')}
          </a>}
        {saved.pendingUntil && <div role="status">Awaiting signature from {customer.email} · Link expires {stamp(saved.pendingUntil)}
          <button disabled={busy} onClick={()=>submit({action:'revoke'})}>Cancel email request</button></div>}
        {draft.warrantyVersion && !customer.email && !customerInk && <p>No email is recorded. Use Sign on Device.</p>}
        <p>{final ? 'Both signatures saved. This receipt is final.' : saved.pendingUntil && !engineerInk
          ? 'The engineer can sign while the customer reviews the terms. Both signatures are required to email the final receipt.'
          : locked && customer.email
          ? 'The second signature finalizes the receipt and automatically emails it to ' + customer.email + '.'
          : locked ? 'The second signature makes the receipt final.' : 'Save the details before signing. Both signatures are required to email the receipt.'}</p>
        <div className="report-grid">
          {Object.entries(roles).map(([role, label]) => {
            const ink = draft[role + 'Ink']
            return <div key={role}>
              <strong>{label} signature</strong>
              {ink ? <>
                <div><img width="112" src={ticketMark(ink)} alt={label + ' signature'} /></div>
                <div>{ink.name} · {stamp(ink.signedAt)}</div>
                {!final && <button disabled={busy} onClick={() => submit({ action: 'clear', role })}>Clear signature</button>}
              </> : <div><button className="secondary" disabled={!ready} onClick={() => { setError(''); setSigner(role) }}>Sign on Device</button>
                {role === 'customer' && draft.warrantyVersion && !saved.pendingUntil &&
                  <button disabled={!ready || !customer.email} onClick={()=>submit({action:'invite'})}>Send Email</button>}
              </div>}
            </div>
          })}
        </div>
        {final && !customer.email && <p>No customer email is recorded. Export the signed PDF to share it.</p>}
      </>
  )
  if (final) return <ReceiptEmail saved={saved} pdf={pdf} busy={busy} error={error}
    retry={()=>submit({action:'email'})} onClose={close}>{content}</ReceiptEmail>
  return (
    <CustomerDialog {...dialog} saving={busy} onClose={close}>
      <div className="report-editor">{content}</div>
      <div className="report-actions">
        {error && !signer && <span role="alert">{error}</span>}
        <span role="status">{busy ? 'Please wait…' : saved.emailedAt ? 'Email sent · ' + stamp(saved.emailedAt) : dirty ? 'Unsaved changes' : number ? 'Saved' : ''}</span>
        <button disabled={!ready} onClick={() => window.open(pdf, '_blank', 'noopener')}>Preview / Print</button>
        <button disabled={!ready} onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}>Export PDF</button>
        <button className="primary" disabled={busy || locked || Boolean(number && !dirty)}
            onClick={() => submit({ action: 'save', items, engineer, whatsapp })}>Save receipt</button>
      </div>
      {signer === 'customer' && draft.warrantyVersion ? createPortal(
        <div className="tickets" onCancel={event=>event.stopPropagation()}>
          <CustomerDialog title={warrantyTitle} icon={ShieldCheck} className="warranty-dialog" saving={busy}
            onClose={()=>{setSigner('');setError('')}}>
            <WarrantyTerms receipt={draft} submit={submit} busy={busy} error={error} pendingUntil={saved.pendingUntil}
              close={()=>{setSigner('');setError('')}}/>
          </CustomerDialog>
        </div>,document.body) : signer && <Signing role={signer} receipt={draft} pdf={pdf} busy={busy} error={error} submit={submit}
        close={event => { if (busy) return event?.preventDefault(); setSigner(''); setError('') }} />}
    </CustomerDialog>
  )
}
