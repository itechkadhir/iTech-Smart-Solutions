import { useState } from 'react'
import { Check, ChevronDown, ListFilter, Package, Pencil, Plus, Trash2 } from 'lucide-react'
import { recordPageSize } from '../../shared/recordOptions.mjs'
import CustomerDialog from './CustomerDialog.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import Pagination from './Pagination.jsx'
import { DeleteDialog, RowMenu } from './RecordActions.jsx'
import { request, useRead } from './useRecords.js'
import './ProductMaster.css'

const actions = [
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

function masterPath(product) {
  return product ? '/products/types' : '/products/categories'
}

function codeLabel(item) {
  if (!item.classificationCode) return 'Not configured'
  return item.classificationType
    ? item.classificationType + ' ' + item.classificationCode
    : item.classificationCode + ' (confirm type)'
}

function MasterForm({ record, categories, product, onClose, onSaved }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [categoryType, setCategoryType] = useState(() =>
    categories.find(category => category.id === Number(record.categoryId))?.categoryType ?? '',
  )
  const [categoryId, setCategoryId] = useState(record.categoryId ?? '')
  const choices = record.id
    ? categories
    : categories.filter(category => category.categoryType === categoryType)
  const kind = product ? 'Product' : 'Category'
  const title = (record.id ? 'Edit ' : 'Add ') + kind

  async function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hsnCode = form.get('hsnCode')
    const path = masterPath(product)
    setSaving(true)
    setError('')
    try {
      await request(record.id ? path + '/' + record.id : path, {
        method: record.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          ...(!record.id && { categoryType, description: '', displayOrder: 0, active: true }),
          ...(product && { categoryId: Number(form.get('categoryId')) }),
          ...(hsnCode !== null && hsnCode !== (record.classificationCode ?? '') && { hsnCode }),
        }),
      })
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <CustomerDialog
      title={title}
      icon={Package}
      className="master-dialog"
      saving={saving}
      onClose={onClose}
    >
      <form className="customer-form" onSubmit={save}>
        <fieldset disabled={saving}>
          {!record.id && (
            <label>
              Type
              <select
                name="categoryType"
                required
                data-initial-focus
                value={categoryType}
                onChange={event => {
                  setCategoryType(event.target.value)
                  setCategoryId('')
                }}
              >
                <option value="">Select type</option>
                <option>Software</option>
                <option>Hardware</option>
              </select>
            </label>
          )}
          {product && (
            <label>
              Product Category
              <select
                name="categoryId"
                required
                disabled={!record.id && !categoryType}
                value={categoryId}
                onChange={event => setCategoryId(event.target.value)}
              >
                <option value="">Select category</option>
                {choices.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                    {category.active ? '' : ' (Inactive)'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {kind} Name
            <input
              name="name"
              required
              disabled={!record.id && !categoryType}
              maxLength={255}
              defaultValue={record.name}
            />
          </label>
          {product && record.classificationType === 'SAC' && (
            <label>
              HSN / SAC Code
              <input readOnly value={codeLabel(record)} />
            </label>
          )}
          {product && record.classificationType !== 'SAC' && (
            <label>
              HSN Code
              <input
                name="hsnCode"
                defaultValue={record.classificationCode ?? ''}
                inputMode="numeric"
                pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}"
                title="Enter 4, 6 or 8 digits."
              />
            </label>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button type="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={saving}>
            <Check size={17} /> {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </CustomerDialog>
  )
}

function MasterList({ data, product, reload }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [availability, setAvailability] = useState('All codes')
  const [record, setRecord] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [page, setPage] = useState(1)
  const names = new Map(data.categories.map((item) => [item.id, item.name]))
  const label = product ? 'Search products' : 'Search categories'
  const term = query.trim().toLowerCase()
  const matches = (product ? data.products : data.categories).filter(
    (item) =>
      (!category || item.categoryId === Number(category)) &&
      (availability === 'All codes' || Boolean(item.classificationCode) === (availability === 'With code')) &&
      (item.name.toLowerCase().includes(term) || item.classificationCode?.includes(term)),
  )
  const number = Math.min(page, Math.max(1, Math.ceil(matches.length / recordPageSize)))
  const offset = (number - 1) * recordPageSize

  return (
    <section className="panel product-master">
      <div className="line">
        <h2>
          {product ? 'Product Names' : 'Product Categories'} ({matches.length})
        </h2>
        <DirectorySearch
          label={label}
          placeholder={product ? 'Product name or code' : label}
          value={query}
          onChange={(value) => {
            setQuery(value)
            setPage(1)
          }}
        />
        {product && (
          <div className="record-tools">
            <label className="record-sort">
              <ListFilter size={15} />
              <b>{names.get(Number(category)) || 'All categories'}</b>
              <ChevronDown size={14} />
              <select
                aria-label="Filter by category"
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value)
                  setPage(1)
                }}
              >
                <option value="">All categories</option>
                {data.categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="record-sort">
              <b>{availability}</b>
              <ChevronDown size={14} />
              <select
                aria-label="Filter by code availability"
                value={availability}
                onChange={(event) => {
                  setAvailability(event.target.value)
                  setPage(1)
                }}
              >
                <option>All codes</option>
                <option>With code</option>
                <option>Missing code</option>
              </select>
            </label>
          </div>
        )}
        <button className="primary" onClick={() => setRecord({ categoryId: category })}>
          <Plus size={17} /> {product ? 'Add Product' : 'Add Category'}
        </button>
      </div>
      <Pagination
        label={product ? 'Product pages' : 'Category pages'}
        pagination={{
          number,
          hasPrevious: number > 1,
          hasNext: offset + recordPageSize < matches.length,
          previous: () => setPage(number - 1),
          next: () => setPage(number + 1),
        }}
      />
      {!matches.length && <p>No matches</p>}
      {matches.slice(offset, offset + recordPageSize).map((item) => (
        <div className="master-record" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            {product && (
              <p>{names.get(item.categoryId)} · {codeLabel(item)}</p>
            )}
          </div>
          <RowMenu
            name={item.name}
            menuLabel={product ? 'Product actions' : 'Category actions'}
            actions={actions}
            onChoose={action => action === 'delete' ? setDeleting(item) : setRecord(item)}
          />
        </div>
      ))}
      {deleting && (
        <DeleteDialog
          kind={product ? 'product' : 'category'}
          onClose={() => setDeleting(null)}
          onDelete={() => request(masterPath(product) + '/' + deleting.id, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })}
          onDeleted={() => {
            setDeleting(null)
            reload()
          }}
        >
          This removes <strong>{deleting.name}</strong> from Master Data and new ticket
          choices. Existing tickets keep their saved details.
        </DeleteDialog>
      )}
      {record && (
        <MasterForm
          product={product}
          record={record}
          categories={data.categories}
          onClose={() => setRecord(null)}
          onSaved={() => {
            setRecord(null)
            reload()
          }}
        />
      )}
    </section>
  )
}

export default function ProductMaster() {
  const [product, setProduct] = useState(false)
  const [revision, setRevision] = useState(0)
  const { data, error, retry } = useRead('/products?view=master', { revision })
  return (
    <div className="tickets">
      <div className="line">
        <h1>Master Data</h1>
        <div className="customer-actions">
          {[false, true].map((types) => (
            <button
              key={String(types)}
              className={types === product ? 'primary' : 'secondary'}
              aria-pressed={types === product}
              onClick={() => setProduct(types)}
            >
              {types ? 'Product Names' : 'Product Categories'}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <div role="alert" className="line panel">
          {error}
          <button onClick={retry}>Retry</button>
        </div>
      )}
      {!data && !error && <p role="status">Loading…</p>}
      {data && (
        <MasterList
          key={String(product)}
          data={data}
          product={product}
          reload={() => setRevision((n) => n + 1)}
        />
      )}
    </div>
  )
}
