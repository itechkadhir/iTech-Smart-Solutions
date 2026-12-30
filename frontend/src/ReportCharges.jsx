import { useRef } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import ProductSearch from './ProductSearch.jsx'
import { useRead } from './useRecords.js'
import { currency, taxRateLabel } from './reportAmounts.js'
import {
  newReportProduct,
  priceValue,
  selectTax,
  unitAmounts,
  validReportProduct,
} from './reportPricing.js'
import './ProductDetails.css'

function PriceLine({ line, onChange, options, onRemove }) {
  const amounts = unitAmounts(line)
  const invalid = line.price !== '' && !amounts
  const product = line.id != null

  function priceInput(label, inclusive) {
    return (
      <label>
        {label}
        <input
          name={!product && !inclusive ? 'charges' : undefined}
          inputMode="decimal"
          placeholder="0.00"
          value={priceValue(line, inclusive)}
          onChange={event => onChange({ ...line, price: event.target.value, inclusive })}
          aria-invalid={invalid && line.inclusive === inclusive}
        />
      </label>
    )
  }

  function taxSelect(key, otherRate) {
    return (
      <label>
        {taxRateLabel(key, line.tax118 ? 0 : line[key])}
        <select
          aria-label={key.toUpperCase()}
          value={line.tax118 ? '' : line[key]}
          disabled={otherRate === 18}
          onChange={event => onChange(selectTax(line, key, Number(event.target.value)))}
        >
          {line.tax118 && <option value="" hidden disabled>—</option>}
          <option value="0">None</option>
          <option value="9">9%</option>
          <option value="18">18%</option>
        </select>
      </label>
    )
  }

  return (
    <fieldset className="report-wide report-price">
      <legend>
        {onRemove ? 'Additional product' : product ? line.name + ' × ' + line.quantity : 'Service charge'}
      </legend>
      <div className="report-grid">
        {onRemove && (
          <>
            <label className="report-wide">Brand Name
              <input maxLength={255} value={line.brand ?? ''}
                onChange={event => onChange({ ...line, brand: event.target.value })} />
            </label>
            <ProductSearch
              label="Product Name"
              options={options}
              value={line.name}
              onChange={(name, product) => onChange({ ...line, name, brand: line.brand || product?.brand || '' })}
              allowCustom
              required
            />
            <label>
              Quantity
              <input
                type="number"
                min="1"
                max="4294967295"
                step="1"
                required
                value={line.quantity}
                onChange={({ target }) => onChange({
                  ...line,
                  quantity: target.value === '' ? '' : target.valueAsNumber,
                })}
              />
            </label>
          </>
        )}
        {priceInput(product ? 'Unit price (₹)' : 'Charges (₹)', false)}
        {priceInput(product ? 'Unit price incl. tax (₹)' : 'Total incl. tax (₹)', true)}
        <div className="report-wide report-rates">
          {taxSelect('sgst', line.cgst)}
          {taxSelect('cgst', line.sgst)}
        </div>
        {product && amounts && (!onRemove || validReportProduct(line)) &&
          Number.isSafeInteger(amounts.total * line.quantity * 100) && (
          <strong className="report-wide">
            Product total {currency.format(amounts.total * line.quantity / 100)}
          </strong>
        )}
        {onRemove && (
          <div className="report-wide line product-line-title">
            <button type="button" onClick={onRemove}>
              <Trash2 size={14} /> Remove Product
            </button>
          </div>
        )}
      </div>
    </fieldset>
  )
}

export default function ReportCharges({ pricing, amounts, onChange }) {
  const { extraProducts = [] } = pricing
  const nextId = useRef((extraProducts.at(-1)?.id ?? 0) + 1)
  const { data, error, retry } = useRead('/products', { enabled: extraProducts.length > 0 })
  const options = data?.products ?? []

  function updateExtras(lines) {
    onChange({ ...pricing, extraProducts: lines })
  }

  function updateProduct(index, line) {
    const products = pricing.products.map((item, i) => i === index ? line : item)
    onChange({ ...pricing, products })
  }

  return (
    <>
      <PriceLine line={pricing.service} onChange={service => onChange({ ...pricing, service })} />
      {pricing.products.map((item, index) => (
        <PriceLine key={item.id} line={item} onChange={line => updateProduct(index, line)} />
      ))}
      {extraProducts.length > 0 && error && (
        <div className="report-wide line" role="alert">
          Product list unavailable. You can still type a name.
          <button type="button" onClick={retry}>Retry</button>
        </div>
      )}
      {extraProducts.map(item => (
        <PriceLine
          key={item.id}
          line={item}
          options={options}
          onChange={line => updateExtras(extraProducts.map(row => row === item ? line : row))}
          onRemove={() => updateExtras(extraProducts.filter(row => row !== item))}
        />
      ))}
      <div className="report-wide actions">
        <button
          type="button"
          className="secondary"
          onClick={() => updateExtras([...extraProducts, newReportProduct(nextId.current++)])}
        >
          <Plus size={16} /> Add Product
        </button>
      </div>
      {amounts ? (
        <output className="report-total">
          {(amounts.lines || amounts.taxes?.length > 0) && <span>Before tax {amounts.base}</span>}
          {amounts.taxes?.map(([label, amount]) => <span key={label}>{label} {amount}</span>)}
          <strong>Total amount {amounts.total || '—'}</strong>
          {amounts.words}
          {amounts.advance && <span>Advance amount {amounts.advance}</span>}
          {amounts.balance && <strong>Balance amount {amounts.balance}</strong>}
        </output>
      ) : (
        <p role="alert" id="charges-error">
          {!extraProducts.every(validReportProduct)
            ? 'Enter a product name and a positive whole quantity for each added product.'
            : 'Check that prices are non-negative, have up to two decimal places and fit the report total.'}
        </p>
      )}
    </>
  )
}
