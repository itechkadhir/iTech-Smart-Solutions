import { currency } from './reportAmounts.js'
import { priceValue, selectTax, unitAmounts } from './reportPricing.js'

function PriceLine({ line, onChange }) {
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
        {key.toUpperCase()}
        <select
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
      <legend>{product ? line.name + ' × ' + line.quantity : 'Service charge'}</legend>
      <div className="report-grid">
        {priceInput(product ? 'Unit price (₹)' : 'Charges (₹)', false)}
        {priceInput(product ? 'Unit price incl. tax (₹)' : 'Total incl. tax (₹)', true)}
        <div className="report-wide report-rates">
          {taxSelect('sgst', line.cgst)}
          {taxSelect('cgst', line.sgst)}
        </div>
        {product && amounts && Number.isSafeInteger(amounts.total * line.quantity * 100) && (
          <strong className="report-wide">
            Product total {currency.format(amounts.total * line.quantity / 100)}
          </strong>
        )}
      </div>
    </fieldset>
  )
}

export default function ReportCharges({ pricing, amounts, onChange }) {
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
          Check that prices are non-negative, have up to two decimal places and fit the report total.
        </p>
      )}
    </>
  )
}
