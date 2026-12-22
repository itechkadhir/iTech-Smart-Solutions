import { useRef } from 'react'
import { Package, Plus, Trash2 } from 'lucide-react'
import { useRead } from './useRecords.js'
import ProductSearch, { useProductOptions } from './ProductSearch.jsx'
import './ProductDetails.css'

function blank(key) {
  return {
    key,
    categoryId: null,
    categoryName: '',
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
    savedSerials: line.serials,
    serials: line.serials.join('\n'),
  }))
}

function started(line, showSerialNumbers) {
  return Boolean(
    line.categoryName ||
    line.product ||
    line.brand ||
    line.model ||
    line.problem ||
    (showSerialNumbers ? line.serials : line.savedSerials?.length) ||
    line.quantity !== '1',
  )
}

function serials(line, showSerialNumbers) {
  // Manual product drafts are shared. Only retain saved serials when the field is hidden.
  if (!showSerialNumbers) return line.savedSerials ?? []
  return line.serials
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean)
}

export function productPayload(lines, showSerialNumbers) {
  return lines.filter(line => started(line, showSerialNumbers)).map((line) => ({
    id: line.id,
    categoryId: line.categoryId,
    productId: line.productId,
    ...(line.productId == null && !line.historical && { product: line.product.trim() }),
    brand: line.brand,
    model: line.model,
    quantity: Number(line.quantity),
    problem: line.problem,
    serials: serials(line, showSerialNumbers),
  }))
}

function ProductRow({
  line, index, required, manual, showSerialNumbers, categories, products, change, remove,
}) {
  const available = line.categoryId
    ? products.filter((item) => item.categoryId === line.categoryId)
    : products
  const numbers = serials(line, showSerialNumbers)
  const many = Number(line.quantity) > 1 || line.serials.includes('\n')
  const SerialField = many ? 'textarea' : 'input'

  function selectCategory(text, item) {
    if (line.categoryId && item?.id === line.categoryId) return
    change({
      categoryId: item?.id ?? null,
      categoryName: item?.name ?? text,
      productId: null,
      product: '',
      historical: false,
    })
  }

  function selectProduct(text, item) {
    change({
      productId: item?.id ?? null,
      product: item?.name ?? text,
      historical: false,
      ...(item && { categoryId: item.categoryId, categoryName: item.group }),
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
      <div className={showSerialNumbers ? 'product-fields' : 'product-fields without-serial'}>
        {manual ? (
          <label className="manual-product-name">
            Product Name
            <input
              maxLength={255}
              value={line.product}
              required={required && !line.historical}
              onChange={event => change({
                product: event.target.value,
                productId: null,
                categoryId: null,
                categoryName: '',
                historical: false,
              })}
            />
          </label>
        ) : (
          <>
            <ProductSearch
              label="Product Category"
              options={categories}
              selected={Boolean(line.categoryId)}
              value={line.categoryName}
              onChange={selectCategory}
            />
            <ProductSearch
              label="Product Name"
              options={available}
              selected={Boolean(line.productId || line.historical)}
              value={line.product}
              required={required && !line.historical}
              onChange={selectProduct}
            />
          </>
        )}
        <label className="product-quantity">
          Quantity
          <input
            type="number"
            min={showSerialNumbers ? 1 : Math.max(1, numbers.length)}
            max="4294967295"
            step="1"
            required
            value={line.quantity}
            onChange={(event) => change({ quantity: event.target.value })}
          />
        </label>
        <label>
          Brand
          <input
            maxLength={255}
            value={line.brand}
            onChange={(event) => change({ brand: event.target.value })}
          />
        </label>
        <label>
          Model Number
          <input
            maxLength={255}
            value={line.model}
            onChange={(event) => change({ model: event.target.value })}
          />
        </label>
        {showSerialNumbers && (
          <label>
            Serial Number
            <SerialField
              aria-label="Serial Number"
              required
              value={line.serials}
              rows={many ? 2 : undefined}
              placeholder={many ? 'One per line' : undefined}
              ref={(field) =>
                field?.setCustomValidity(
                  numbers.length !== Number(line.quantity)
                    ? 'Enter one serial number per Warranty unit.'
                    : numbers.some((number) => number.length > 255)
                      ? 'Use at most 255 characters per serial number.'
                      : '',
                )
              }
              onChange={(event) => change({ serials: event.target.value })}
            />
          </label>
        )}
        <label className="full">
          Product-specific Problem
          <input
            maxLength={4000}
            value={line.problem}
            onChange={(event) => change({ problem: event.target.value })}
          />
        </label>
      </div>
    </div>
  )
}

export default function ProductDetails({
  visible, required, lines, setLines, catalog, showSerialNumbers,
}) {
  const nextKey = useRef(lines.at(-1).key + 1)
  const manual = catalog === 'Manual'
  const path = catalog === 'Software' || catalog === 'Hardware'
    ? '/products?type=' + catalog
    : '/products'
  const { data, error, retry } = useRead(path, { enabled: Boolean(visible) && !manual })
  const categories = data?.categories ?? []
  const products = useProductOptions(data)
  const quantity = lines.reduce((total, line) => {
    const count = Number(line.quantity)
    return total + (Number.isInteger(count) && count > 0 ? count : 0)
  }, 0)

  return (
    <fieldset className="product-details" disabled={!visible}>
      <legend>
        <Package size={17} /> Product Details
      </legend>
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
          line={line}
          index={index}
          manual={manual}
          showSerialNumbers={showSerialNumbers}
          required={required || lines.length > 1 || started(line, showSerialNumbers)}
          categories={categories}
          products={products}
          change={(patch) =>
            setLines((rows) => rows.map((row) => (row === line ? { ...row, ...patch } : row)))
          }
          remove={() => setLines((rows) => rows.filter((row) => row !== line))}
        />
      ))}
      <div className="line product-total">
        <small aria-live="polite">
          Total entries {lines.length} · Total quantity {quantity}
        </small>
        <button
          type="button"
          className="secondary"
          onClick={() => setLines([...lines, blank(nextKey.current++)])}
        >
          <Plus size={16} /> Add Product
        </button>
      </div>
    </fieldset>
  )
}
