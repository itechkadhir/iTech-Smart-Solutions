import { useLayoutEffect, useRef, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import ProductSearch from './ProductSearch.jsx'
import { request, useRead } from './useRecords.js'
import { inr, productAmounts } from './quotation.js'
import { taxRateLabel } from './reportAmounts.js'
import { pricedAmounts } from './reportPricing.js'
import './AcceptedCharges.css'

// Load the exact price inputs once, including inclusive line amounts and IGST.
// The accepted quotation stays immutable even when the report is saved.
async function originalItems(quote, ticketId) {
  const { quote: latest, earlier, accepted, signed, link } = await request('/quotations/revisions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: quote.id }),
  })
  const approved = [latest, ...earlier].find(item => item.number === quote.number)
  if (signed || link.id !== ticketId || accepted !== quote.number || !approved) {
    throw Error('The ticket or accepted quotation changed. Reopen the report.')
  }
  return approved.items.map(({ id, brand, name, description, quantity, price, inclusive, inclusiveAmount, sgst, cgst, igst }) => ({
    id, brand: brand ?? '', name, description: description ?? '', quantity: quantity === '' ? '' : Number(quantity),
    price, inclusive: Boolean(inclusive), sgst, cgst, igst: igst ?? 0,
    ...(inclusiveAmount !== undefined && { inclusiveAmount }),
  }))
}

function ProductEditor({ editor, setEditor, preview, apply }) {
  const { item, index } = editor
  const form = useRef(null)
  useLayoutEffect(() => {
    form.current.scrollIntoView({ block: 'nearest' })
  }, [])
  const { data, error } = useRead('/products')
  const line = productAmounts(item)
  const unit = productAmounts({ ...item, quantity: 1, inclusiveAmount: undefined })
  const validPrice = item.price !== '' && line && unit
  function change(fields) {
    const next = { ...item, ...fields }
    if ('price' in fields || 'quantity' in fields) delete next.inclusiveAmount
    setEditor({ ...editor, item: next })
  }

  function priceInput(label, inclusive) {
    const converted = inclusive ? unit?.gross : unit?.unit
    const value = inclusive === item.inclusive ? item.price :
      validPrice ? (converted / 100).toFixed(2) : ''
    return (
      <label>{label}
        <input inputMode="decimal" placeholder="0.00" value={value}
          onChange={event => change({ price: event.target.value, inclusive })} />
      </label>
    )
  }

  function taxInput(key, other) {
    return (
      <label>{taxRateLabel(key, item[key])}
        <select aria-label={key.toUpperCase()} value={item[key]} onChange={event => {
          const rate = Number(event.target.value)
          change({ [key]: rate, [other]: rate === 18 || item[other] === 18 ? 0 : item[other] })
        }}>
          <option value="0">None</option><option value="9">9%</option><option value="18">18%</option>
        </select>
      </label>
    )
  }

  return (
    <fieldset ref={form} className="report-price report-product-editor">
      <legend>{index === null ? 'Add Product' : 'Edit Product'}</legend>
      <div className="report-grid">
        <label className="report-wide">Brand Name
          <input maxLength={255} value={item.brand ?? ''} onChange={event => change({ brand: event.target.value })} />
        </label>
        <ProductSearch label="Product Name" options={data?.products ?? []} value={item.name}
          onChange={(name, product) => change({ name, brand: item.brand || product?.brand || '' })} allowCustom />
        <label>Quantity
          <input type="number" min="1" step="1" value={item.quantity}
            onChange={event => change({ quantity: event.target.value === '' ? '' : event.target.valueAsNumber })} />
        </label>
        {priceInput('Unit price (₹)', false)}
        {priceInput('Unit price incl. tax (₹)', true)}
        {item.igst ? <label>{taxRateLabel('igst', item.igst)}
          <select aria-label="IGST" value={item.igst} onChange={() => change({ igst: 0 })}>
            <option value="18">18%</option><option value="0">None</option>
          </select>
        </label> : <>{taxInput('sgst', 'cgst')}{taxInput('cgst', 'sgst')}</>}
        {error && <p className="report-wide">Product list unavailable. You can still type a name.</p>}
        {!preview && item.name.trim() && item.price !== '' &&
          <p role="alert">Check quantity, price and tax. The subtotal must cover the discount.</p>}
      </div>
      <div className="line">
        {validPrice && <strong>Product total {inr(line.gross)}</strong>}
        <button type="button" className="secondary" onClick={() => setEditor(null)}>Cancel</button>
        <button type="button" className="primary" disabled={!preview} onClick={apply}>
          {index === null ? 'Add to Report' : 'Update Product'}
        </button>
      </div>
    </fieldset>
  )
}

export default function AcceptedCharges({ report, ticket, amounts, signed, busy, editor, setEditor, onChange }) {
  const quote = report.acceptedQuote
  const [error, setError] = useState('')
  const disabled = busy || Boolean(editor)
  async function start(index) {
    setError('')
    setEditor({ loading: true })
    try {
      const items = report.reportProducts ?? await originalItems(quote, ticket.id)
      const item = index === null ? {
        id: crypto.randomUUID(), brand: '', name: '', quantity: 1, price: '', inclusive: false, sgst: 9, cgst: 9, igst: 0,
      } : items[index]
      setEditor({ items, item, index })
    } catch (reason) {
      setError(reason.message)
      setEditor(null)
    }
  }

  const items = editor?.items?.slice()
  if (items) items[editor.index ?? items.length] = { ...editor.item, brand: editor.item.brand?.trim() ?? '', name: editor.item.name.trim() }
  const preview = items && pricedAmounts({ ...report, reportProducts: items }, ticket.advanceAmount)
  const shown = preview || amounts

  return (
    <div className="report-wide accepted-charges">
      <div className="line"><strong>{quote.number} · Accepted</strong>{!signed && <span>Service Report only</span>}</div>
      <table>
        <thead><tr><th>Product / Service</th><th>Qty</th><th>Unit price</th><th>Amount</th>{!signed && <th>Edit</th>}</tr></thead>
        <tbody>
          {amounts.lines.map((line, index) => (
            <tr key={line.id} data-editing={editor?.index === index}>
              <td>{line.name}</td><td>{line.quantity}</td><td>{line.unit}</td><td>{line.total}</td>
              {!signed && <td><button type="button" disabled={disabled} aria-label={'Edit ' + line.name}
                onClick={() => start(index)}><Pencil size={16} /></button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!signed && <button type="button" className="secondary" disabled={disabled} onClick={() => start(null)}>
        <Plus size={16} /> Add Product
      </button>}
      {error && <p role="alert">{error}</p>}
      {editor?.loading && <p role="status">Loading products…</p>}
      {items && <ProductEditor editor={editor} setEditor={setEditor} preview={preview}
        apply={() => { onChange(items); setEditor(null) }} />}
      <output className="report-total">
        {preview && <div className="line"><b>Updated charges</b><span>Preview</span></div>}
        {shown.discount && <><span>Subtotal {shown.subtotal}</span><span>Discount −{shown.discount}</span></>}
        <div className="line"><span>Before tax {shown.base}</span>
          {shown.taxes.map(([label, value]) => <span key={label}>{label} {value}</span>)}
        </div>
        <strong>Total amount {shown.total}</strong>
        {!preview && shown.words}
        {shown.advance && <span>Advance amount {shown.advance}</span>}
        {shown.balance && <strong>Balance amount {shown.balance}</strong>}
      </output>
    </div>
  )
}
