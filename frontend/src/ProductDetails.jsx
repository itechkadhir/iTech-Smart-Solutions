import { useRef } from 'react'
import { Package, Plus, Search, Trash2 } from 'lucide-react'
import { useRead } from './useRecords.js'
import ProductSearch from './ProductSearch.jsx'
import './ProductDetails.css'

function blank(key) {
  return {
    key,
    productId: null,
    product: '',
    brand: '',
    model: '',
    quantity: '1',
    serials: '',
    problem: '',
  }
}

export function initialProducts(ticket) {
  if (!ticket?.products?.length) return [blank(0)]
  return ticket.products.map((line, index) => ({
    ...line,
    key: index,
    historical: !line.productId,
    quantity: String(line.quantity),
    serials: line.serials.join('\n'),
  }))
}

function started(line) {
  return Boolean(
    line.product ||
    line.brand ||
    line.model ||
    line.problem ||
    line.serials ||
    line.quantity !== '1',
  )
}

function serials(line) {
  return line.serials
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean)
}

export function productPayload(lines) {
  return lines.filter(started).map((line) => ({
    id: line.id,
    productId: line.productId,
    ...(line.productId == null && !line.historical && { product: line.product.trim() }),
    brand: line.brand,
    model: line.model,
    quantity: Number(line.quantity),
    problem: line.problem,
    serials: serials(line),
  }))
}

function ProductRow({ onCallEntry, addProduct, line, index, required, warranty, manual, sales, showSerials, products, change, remove }) {
  const numbers = serials(line)
  const brand = (
    <label>
      Brand Name
      <input
        maxLength={255}
        value={line.brand}
        onChange={(event) => change({ brand: event.target.value })}
      />
    </label>
  )
  const quantity = (
    <label className="product-quantity">
      Quantity
      <input
        type="number"
        min={showSerials ? 1 : Math.max(1, numbers.length)}
        max="4294967295"
        step="1"
        required
        value={line.quantity}
        onChange={(event) => change({ quantity: event.target.value })}
      />
    </label>
  )
  const many = Number(line.quantity) > 1 || line.serials.includes('\n')
  const SerialField = many ? 'textarea' : 'input'

  function selectProduct(text, item) {
    change({
      productId: item?.id ?? null,
      product: item?.name ?? text,
      brand: line.brand || item?.brand || '',
      historical: false,
    })
  }

  return (
    <div className="product-line" role="group" aria-label={'Product ' + (index + 1)}>
      <div className="product-line-title line">
        <strong>Product {index + 1}</strong>
        {index > 0 && (
          <button type="button" onClick={remove}>
            <Trash2 size={14} /> Remove Product
          </button>
        )}
      </div>
      <div className="product-fields">
        {onCallEntry && brand}
        {manual ? (
          <label className="manual-product-name">
            {onCallEntry ? 'Product' : 'Product Name'}
            <input
              maxLength={255}
              value={line.product}
              required={required && !line.historical}
              onChange={event => selectProduct(event.target.value)}
            />
          </label>
        ) : (
          <ProductSearch
            icon={Search}
            label={onCallEntry ? 'Product' : 'Product Name'}
            allowCustom={onCallEntry}
            options={products}
            selected={Boolean(line.productId || line.historical)}
            value={line.product}
            required={required && !line.historical}
            onChange={selectProduct}
          />
        )}
        {!onCallEntry && quantity}
        {!onCallEntry && brand}
        <label>
          Model Number
          <input
            maxLength={255}
            value={line.model}
            onChange={(event) => change({ model: event.target.value })}
          />
        </label>
        {showSerials && (
          <label>
            Serial Number
            <SerialField
              aria-label="Serial Number"
              value={line.serials}
              rows={many ? 2 : undefined}
              placeholder={many ? 'One per line' : undefined}
              ref={(field) =>
                field?.setCustomValidity(
                  warranty && numbers.length !== Number(line.quantity)
                    ? 'Enter one serial number per Warranty unit.'
                    : numbers.length > Number(line.quantity)
                    ? 'Enter at most one serial number per unit.'
                    : numbers.some((number) => number.length > 255)
                      ? 'Use at most 255 characters per serial number.'
                      : '',
                )
              }
              onChange={(event) => change({ serials: event.target.value })}
            />
          </label>
        )}
        <label className={showSerials ? 'full' : 'on-call-problem'}>
          {sales || onCallEntry ? 'Product Specification' : 'Product-specific Problem'}
          <input
            maxLength={4000}
            value={line.problem}
            onChange={(event) => change({ problem: event.target.value })}
          />
        </label>
        {onCallEntry && quantity}
        {onCallEntry && addProduct}
      </div>
    </div>
  )
}

export default function ProductDetails({ department, onCallEntry = false, visible, required, warranty, lines, setLines, manual, sales, showSerials }) {
  const nextKey = useRef(lines.at(-1).key + 1)
  const path = department ? '/products?ticketDepartment=' + encodeURIComponent(department) : '/products'
  const { data, error, retry } = useRead(path, { enabled: Boolean(visible) && !manual })
  const products = data?.products ?? []
  const quantity = lines.reduce((total, line) => {
    const count = Number(line.quantity)
    return total + (Number.isInteger(count) && count > 0 ? count : 0)
  }, 0)

  const addProduct = (
    <button
      type="button"
      className="secondary"
      onClick={() => setLines([...lines, blank(nextKey.current++)])}
    >
      <Plus size={16} /> Add Product
    </button>
  )
  return (
    <section className="ticket-section product-details" aria-labelledby="ticket-products-title">
      <div className="line">
        <h3 id="ticket-products-title"><Package size={18} /> Product details</h3>
        {!onCallEntry && addProduct}
      </div>
      {!manual && !data && !error && <p role="status">Loading products…</p>}
      {error && (
        <div className="line" role="alert">
          {error}
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      {lines.map((line, index) => (
        <ProductRow
          key={line.key}
          onCallEntry={onCallEntry}
          addProduct={index === lines.length - 1 ? addProduct : null}
          line={line}
          index={index}
          manual={manual}
          sales={sales}
          showSerials={showSerials}
          warranty={warranty}
          required={required || lines.length > 1 || started(line)}
          products={products}
          change={(patch) =>
            setLines((rows) => rows.map((row) => (row === line ? { ...row, ...patch } : row)))
          }
          remove={() => setLines((rows) => rows.filter((row) => row !== line))}
        />
      ))}
      <div className="line product-total" hidden={lines.length === 1 && quantity === 1}>
        <small aria-live="polite">
          Total entries {lines.length} · Total quantity {quantity}
        </small>
      </div>
    </section>
  )
}
