import { useRef, useState } from 'react'
import { BookUser, Package, Plus, Trash2 } from 'lucide-react'
import DirectorySearch from './DirectorySearch.jsx'
import Pagination from './Pagination.jsx'
import ProductSearch from './ProductSearch.jsx'
import { useRead } from './useRecords.js'
import { useRecordPage } from './usePages.js'
import { newReportProduct, priceValue, selectTax } from './reportPricing.js'
import { maxQuotationLines, money, quotationDay, quotationLine } from '../../shared/reports/quotation.mjs'

export function QuotationCustomerResults({ term, onPick, startQuotation = false }) {
  const directory = useRecordPage('/customers/search', {
    params: { term, history: true },
    delay: 160,
  })
  return (
    <>
      {directory.error && (
        <button type="button" onClick={directory.retry}>Could not load customers. Retry</button>
      )}
      {directory.loading && <p role="status">Searching customers…</p>}
      {directory.data && !directory.records.length && <p role="status">No matching customers</p>}
      <Pagination label="Matching customers" pagination={directory.pagination} />
      {directory.records.map(({ serial, name, contact, mobile, email, address }) => (
        <button
          key={serial}
          type="button"
          className="quote-match"
          aria-haspopup={startQuotation ? 'dialog' : undefined}
          onClick={() => onPick({
            name: name || contact || '',
            mobile: mobile || '',
            email: email || '',
            address: address || '',
          })}
        >
          {name || contact || 'Unnamed customer'}
          <small>{mobile || email}</small>
          {startQuotation && <span>Create Quotation</span>}
        </button>
      ))}
    </>
  )
}

function CustomerLookup({ onPick }) {
  const [search, setSearch] = useState('')
  const term = search.trim()
  return (
    <div
      className="quote-lookup full"
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search') event.preventDefault()
      }}
    >
      <DirectorySearch
        label="Search customers"
        placeholder="Search saved customers"
        value={search}
        onChange={setSearch}
      />
      {term && (
        <QuotationCustomerResults
          term={term}
          onPick={customer => {
            onPick(customer)
            setSearch('')
          }}
        />
      )}
    </div>
  )
}

function UnitPrice({ line, inclusive, onChange }) {
  return (
    <label>
      {inclusive ? 'Unit total incl. tax (₹)' : 'Unit price (₹)'}
      <input
        required
        inputMode="decimal"
        maxLength={32}
        placeholder="0.00"
        pattern="(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})"
        title="Enter a non-negative amount with up to two decimal places."
        value={priceValue(line, inclusive)}
        onChange={event => onChange({ ...line, inclusive, price: event.target.value })}
      />
    </label>
  )
}

function ProductLine({ line, options, onChange, onRemove }) {
  const amounts = quotationLine(line)
  return (
    <div className="quote-line full">
      <ProductSearch
        label="Product Name"
        options={options}
        selected={Boolean(line.productId)}
        required
        value={line.name}
        onChange={(name, product) => onChange({ ...line, name, productId: product?.id })}
      />
      <UnitPrice line={line} inclusive={false} onChange={onChange} />
      <label>
        Quantity
        <input
          type="number"
          required
          min="1"
          max="4294967295"
          step="1"
          value={line.quantity}
          onChange={event => onChange({ ...line, quantity: event.target.value === '' ? '' : Number(event.target.value) })}
        />
      </label>
      {['sgst', 'cgst'].map(key => (
        <label key={key}>
          {key.toUpperCase()}
          <select
            value={line[key]}
            disabled={line[key === 'sgst' ? 'cgst' : 'sgst'] === 18}
            onChange={event => onChange(selectTax(line, key, Number(event.target.value)))}
          >
            {[0, 9, 18].map(rate => <option key={rate} value={rate}>{rate}%</option>)}
          </select>
        </label>
      ))}
      <UnitPrice line={line} inclusive onChange={onChange} />
      <div className="line full">
        <strong>Line total {amounts ? money(amounts.total) : '—'}</strong>
        {onRemove && (
          <button type="button" onClick={onRemove}>
            <Trash2 size={16} /> Remove Product
          </button>
        )}
      </div>
    </div>
  )
}

export default function QuotationEditor({ draft, onChange }) {
  const next = useRef(draft.products.length + 1)
  const { data, error, retry } = useRead('/products')
  const options = data?.products ?? []
  const { products } = draft
  function update(products) {
    onChange({ ...draft, products })
  }
  return (
    <>
      <section className="ticket-section quote-customer">
        <h3 className="full"><BookUser size={17} /> Customer details</h3>
        {draft.id != null && (
          <CustomerLookup onPick={customer => onChange({ ...draft, ...customer })} />
        )}
        {Object.entries({ name: 'Customer name', mobile: 'Mobile number', email: 'Email ID' })
          .map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type={key === 'email' ? 'email' : key === 'mobile' ? 'tel' : 'text'}
                maxLength={255}
                required={key === 'name'}
                value={draft[key]}
                onChange={event => onChange({ ...draft, [key]: event.target.value })}
              />
            </label>
          ))}
        <label className="full">
          Address details
          <textarea
            rows={2}
            maxLength={4000}
            value={draft.address}
            onChange={event => onChange({ ...draft, address: event.target.value })}
          />
        </label>
      </section>
      <section className="ticket-section quote-customer">
        <h3 className="full">Subject / Reference</h3>
        <label>
          Subject
          <input
            maxLength={255}
            value={draft.subject}
            onChange={event => onChange({ ...draft, subject: event.target.value })}
          />
        </label>
        <label>
          Reference
          <input
            maxLength={255}
            value={draft.reference}
            onChange={event => onChange({ ...draft, reference: event.target.value })}
          />
        </label>
        <label>
          Valid until
          <input
            type="date"
            min={draft.id ? '1000-01-01' : quotationDay()}
            max="9999-12-31"
            value={draft.validUntil}
            onChange={event => onChange({ ...draft, validUntil: event.target.value })}
          />
        </label>
      </section>
      <section className="ticket-section">
        <h3 className="full"><Package size={17} /> Product details</h3>
        {error && <button type="button" onClick={retry}>Could not load products. Retry</button>}
        {!error && !data && <p role="status">Loading products…</p>}
        {data && !options.length && <p>No active products in Product Master.</p>}
        {products.map(line => (
          <ProductLine
            key={line.id}
            line={line}
            options={options}
            onChange={item => update(products.map(p => p.id === line.id ? item : p))}
            onRemove={products.length > 1 ? () => update(products.filter(p => p.id !== line.id)) : null}
          />
        ))}
        <div className="full">
          <button
            type="button"
            className="secondary"
            disabled={products.length >= maxQuotationLines}
            onClick={() => update([...products, newReportProduct(next.current++)])}
          >
            <Plus size={16} /> Add Product
          </button>
        </div>
      </section>
    </>
  )
}

