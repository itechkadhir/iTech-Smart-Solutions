import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useRead } from './useRecords.js'
import { quoteTotals } from './quotation.js'
import { formatTotals } from './reportAmounts.js'
import './QuotationVersions.css'

const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export default function QuotationVersions({ quote, busy, error, onClose, onAction }) {
  const modal = useRef(null)
  const [choice, setChoice] = useState(null)
  const { data, error: loadError, retry } = useRead('/quotations/revisions', { params: { id: quote.id } })
  useLayoutEffect(() => {
    const node = modal.current
    node.showModal()
    return () => node.close()
  }, [])

  const versions = data ? [data.quote, ...data.earlier.slice().reverse()] : []
  const selected = versions.find(item => item.number === (choice ?? data.accepted)) ??
    versions.find(item => item.emailedAt && item.signature)
  const charges = selected && quoteTotals(selected, true)
  const amounts = charges && !charges.error && formatTotals(charges.basePaise, charges.taxPaise, data.advance)
  const current = selected && data.accepted === selected.number

  return (
    <dialog ref={modal} className="quote-versions" aria-labelledby="version-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="version-heading">
        <div>
          <h2 id="version-title">Quotation history</h2>
          <span>{quote.name}{data && ' · ' + data.link.id}</span>
        </div>
        <button type="button" aria-label="Close version history" disabled={busy} onClick={onClose}><X size={21} /></button>
      </div>
      <div className="version-body">
        {loadError ? <button type="button" onClick={retry}>Retry loading versions</button> : !data ?
          <p role="status">Loading versions…</p> : <>
          <h3>Which version did the customer approve?</h3>
          {versions.map((item, index) => {
            const sent = item.emailedAt && item.signature
            return (
              <label key={item.number} className="version-option" data-selected={selected === item}>
                <input type="radio" name="quotation-version" value={item.number}
                  checked={selected === item} disabled={!sent || busy} onChange={() => setChoice(item.number)} />
                <div>
                  <b>{item.number}</b> <small>{index === 0 ? 'Latest' : item.issue ? 'Revision ' + item.issue : 'Original'}</small>
                  <span>{date.format(new Date(item.date + 'T00:00:00'))} · {sent ? item.response || 'Pending' : 'Draft'}</span>
                </div>
                <strong>{quoteTotals(item).total}</strong>
              </label>
            )
          })}
          {amounts && <>
            <div className="version-charges">
              <div><h3>{selected.number} · Charges</h3>
                <button type="button" disabled={busy} onClick={() => onAction({
                  mode: 'view', archived: true, quote: selected, totals: quoteTotals(selected),
                })}>View quotation</button>
              </div>
              {charges.lines.map(line => <div key={line.id}>
                <span>{line.name}{line.quantity > 1 && ' × ' + line.quantity}</span><b>{line.total}</b>
              </div>)}
              {charges.discount && <div><span>Discount</span><b>−{charges.discount}</b></div>}
              {charges.taxes.map(([name, value]) => <div key={name}><span>{name}</span><b>{value}</b></div>)}
              <div><strong>Total</strong><strong>{amounts.total}</strong></div>
            </div>
            <div className="version-balance" aria-live="polite">
              <div><b>Service Report</b>{amounts.advance && <span>After {amounts.advance} advance</span>}</div>
              <div><span>Balance due</span><strong>{amounts.balance || amounts.total}</strong></div>
            </div>
          </>}
          {charges?.error && <p role="alert">{charges.error}</p>}
          {data.signed && <p>This Service Report is signed. Its charges are locked.</p>}
        </>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="version-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !amounts || current || data?.signed}
          onClick={() => onAction({ mode: 'response', response: 'Accepted', quote: selected, revision: data.revision })}>
          {current ? 'Accepted' : 'Accept'} {selected?.number}
        </button>
      </div>
    </dialog>
  )
}
