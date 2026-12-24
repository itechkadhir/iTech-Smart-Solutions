import { useState } from 'react'
import { Check, ChevronDown, Package, Pencil, Plus, Trash2 } from 'lucide-react'
import { recordPageSize } from '../../shared/recordOptions.mjs'
import CustomerDialog from './CustomerDialog.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import Pagination from './Pagination.jsx'
import { DeleteDialog, RowMenu } from './RecordActions.jsx'
import { request, useRead, writeHeaders } from './useRecords.js'
import './ProductMaster.css'

const actions = [
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

const productPath = '/products/types'

function codeLabel(item) {
  if (!item.classificationCode) return 'Not configured'
  return item.classificationType
    ? item.classificationType + ' ' + item.classificationCode
    : item.classificationCode + ' (confirm type)'
}

function MasterForm({ record, onClose, onSaved }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const title = record.id ? 'Edit Product' : 'Add Product'


  async function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hsnCode = form.get('hsnCode')
    setSaving(true)
    setError('')
    try {
      await request(record.id ? productPath + '/' + record.id : productPath, {
        method: record.id ? 'PUT' : 'POST',
        headers: writeHeaders(record.editVersion),
        body: JSON.stringify({
          name: form.get('name'),
          ...(record.id
            ? { categoryId: record.categoryId }
            : { useGeneral: true, description: '', displayOrder: 0, active: true }),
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
          <label>
            Product Name
            <input
              name="name"
              required
              maxLength={255}
              defaultValue={record.name}
            />
          </label>
          {record.classificationType === 'SAC' && (
            <label>
              HSN / SAC Code
              <input readOnly value={codeLabel(record)} />
            </label>
          )}
          {record.classificationType !== 'SAC' && (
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

function MasterList({ data, reload }) {
  const [query, setQuery] = useState('')
  const [availability, setAvailability] = useState('All codes')
  const [record, setRecord] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [page, setPage] = useState(1)
  const term = query.trim().toLowerCase()
  const matches = data.products.filter(
    (item) =>
      (availability === 'All codes' || Boolean(item.classificationCode) === (availability === 'With code')) &&
      (item.name.toLowerCase().includes(term) || item.classificationCode?.includes(term)),
  )
  const number = Math.min(page, Math.max(1, Math.ceil(matches.length / recordPageSize)))
  const offset = (number - 1) * recordPageSize

  return (
    <section className="panel product-master">
      <div className="line">
        <h2>
          Product Names ({matches.length})
        </h2>
        <DirectorySearch
          label="Search products"
          placeholder="Product name or code"
          value={query}
          onChange={(value) => {
            setQuery(value)
            setPage(1)
          }}
        />
        <div className="record-tools">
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
        <button className="primary" onClick={() => setRecord({})}>
          <Plus size={17} /> Add Product
        </button>
      </div>
      <Pagination
        label="Product pages"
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
            <p>{codeLabel(item)}</p>
          </div>
          <RowMenu
            name={item.name}
            menuLabel="Product actions"
            actions={actions}
            onChoose={action => action === 'delete' ? setDeleting(item) : setRecord(item)}
          />
        </div>
      ))}
      {deleting && (
        <DeleteDialog
          kind="product"
          onClose={() => setDeleting(null)}
          onDelete={() => request(productPath + '/' + deleting.id, {
            method: 'DELETE',
            headers: writeHeaders(deleting.editVersion),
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
          record={record}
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
  const [revision, setRevision] = useState(0)
  const { data, error, retry } = useRead('/products?view=master', { revision })
  return (
    <div className="tickets">
      <div className="line">
        <h1>Master Data</h1>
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
          data={data}
          reload={() => setRevision((n) => n + 1)}
        />
      )}
    </div>
  )
}
