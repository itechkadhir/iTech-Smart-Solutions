import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Lock, Pencil, Plus } from 'lucide-react'
import Quotation, { revisionDraft } from './Quotation.jsx'
import { request } from './useRecords.js'
import './AcceptedCharges.css'

export default function AcceptedCharges({ quote, amounts, signed, ticketId }) {
  const [editor, setEditor] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function revise(index) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { quote: latest, earlier, accepted, signed: locked, link, revision } = await request('/quotations/revisions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: quote.id }),
      })
      const approved = [latest, ...earlier].find(item => item.number === quote.number)
      if (locked || link.id !== ticketId || accepted !== quote.number || !approved) {
        throw Error('The ticket or accepted quotation changed. Reopen the report.')
      }
      const revise = Boolean(latest.emailedAt)
      if (!revise && !window.confirm('Continue editing the existing draft ' + latest.number +
        '? The report will retain ' + quote.number + ' until a new revision is accepted.')) return
      // Number from the latest issue, but carry forward the products and discount the customer approved.
      const draft = revise ? revisionDraft({ ...latest, items: approved.items, discount: approved.discount }, link)
        : { ...latest, ticketKey: link.ticketKey, linkedNumber: link.id }
      const target = index === 'add' ? index : draft.items.findIndex(item => item.id === quote.lines[index].id)
      if (target === -1) throw Error('This item was removed in the latest revision. Open Quotation History to review it.')
      setEditor({ source: { quote: draft, revision, revise }, target })
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="report-wide accepted-charges">
      <div className="line"><strong>{quote.number} · Accepted</strong><span><Lock size={14} /> Prices locked</span></div>
      <table>
        <thead><tr><th>Product / Service</th><th>Qty</th><th>Unit price</th><th>Amount</th>{!signed && <th>Edit</th>}</tr></thead>
        <tbody>
          {amounts.lines.map((line, index) => (
            <tr key={line.id}>
              <td>{line.name}</td><td>{line.quantity}</td><td>{line.unit}</td><td>{line.total}</td>
              {!signed && <td><button type="button" disabled={busy} aria-label={'Edit ' + line.name}
                onClick={() => revise(index)}><Pencil size={16} /></button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!signed && <>
        <button type="button" className="secondary" disabled={busy} onClick={() => revise('add')}>
          <Plus size={16} /> Add Product
        </button>
        <p>Changes require a revised quotation and fresh customer acceptance.</p>
      </>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <output className="report-total">
        {amounts.discount && <><span>Subtotal {amounts.subtotal}</span><span>Discount −{amounts.discount}</span></>}
        <span>Before tax {amounts.base}</span>
        {amounts.taxes.map(([label, value]) => <span key={label}>{label} {value}</span>)}
        <strong>Total amount {amounts.total}</strong>
        {amounts.words}
        {amounts.advance && <span>Advance amount {amounts.advance}</span>}
        {amounts.balance && <strong>Balance amount {amounts.balance}</strong>}
      </output>
      {editor && createPortal(<Quotation active {...editor} onClose={number => {
        setEditor(null)
        if (number) setNotice(number + ' saved. Send it from Quotation History and record the customer response there.')
      }} />, document.body)}
    </div>
  )
}
