import { useLayoutEffect, useRef, useState } from 'react'
import {
  Cctv, Check, ChevronDown, Eye, History, Keyboard, Laptop, Monitor, Mouse,
  Package, PackagePlus, Pencil, Plus, Printer, Router, Trash2, X,
} from 'lucide-react'
import { SortBy, useView, ViewToggle } from './RecordTools.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import CustomerPages from './CustomerPages.jsx'
import { DeleteDialog, RowMenu } from './RecordActions.jsx'
import { request, useRead } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { recordPageSize as pageSize } from '../../shared/recordOptions.mjs'
import './NewTicket.css'
import './TicketCreate.css'
import './TicketHistory.css'
import './ProductMaster.css'

const actions = [
  { key: 'view', label: 'View Product', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

const productPath = '/products'

function productHeaders(record) {
  return {
    'Content-Type': 'application/json',
    ...(record.editVersion && { 'X-Record-Version': record.editVersion }),
  }
}

function codeLabel(item) {
  if (!item.classificationCode) return 'Not configured'
  return item.classificationType
    ? item.classificationType + ' ' + item.classificationCode
    : item.classificationCode + ' (confirm type)'
}

function MasterForm({ record, onClose, onSaved }) {
  const { close, markChanged } = useDiscardGuard(onClose)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const Icon = record.id ? Pencil : PackagePlus

  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    modal.querySelector('[data-initial-focus]').focus()
    return () => modal.close()
  }, [])

  async function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hsnCode = form.get('hsnCode')
    setSaving(true)
    setError('')
    try {
      await request(record.id ? productPath + '/' + record.id : productPath, {
        method: record.id ? 'PUT' : 'POST',
        headers: productHeaders(record),
        body: JSON.stringify({
          name: form.get('name'),
          ...(!record.id && { description: '', displayOrder: 0, active: true }),
          ...(hsnCode !== null && (!record.id || hsnCode !== (record.classificationCode ?? '')) && { hsnCode }),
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
    <dialog className="new-ticket ticket-create master-dialog" ref={dialog}
      aria-labelledby="product-title" onCancel={event => saving ? event.preventDefault() : close(event)}>
      <div className="ticket-heading">
        <span className="ticket-symbol"><Icon size={22} /></span>
        <h2 id="product-title">{record.id ? 'Edit Product' : 'Add Product'}</h2>
        <button type="button" aria-label="Close" disabled={saving} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={save} onChangeCapture={markChanged}>
        <div className="ticket-fields">
          <fieldset className="ticket-section" disabled={saving} aria-labelledby="product-details-title">
            <h3 className="full" id="product-details-title"><Package size={18} /> Product details</h3>
            <label>
              Product Name
              <input
                name="name"
                required
                data-initial-focus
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
        </div>
        <div className="ticket-footer">
          <button type="button" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={saving}>
            <Check size={17} /> {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

const productIcons = [
  [/cctv|camera/i, Cctv], [/desktop|monitor/i, Monitor], [/keyboard/i, Keyboard],
  [/laptop|notebook/i, Laptop], [/switch|router|modem/i, Router], [/printer/i, Printer], [/mouse/i, Mouse],
]

function ProductIcon({ name }) {
  const Icon = productIcons.find(([pattern]) => pattern.test(name))?.[1] ?? Package
  return <Icon aria-hidden="true" />
}

function ProductView({ item, onClose }) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [])

  return (
    <dialog ref={dialog} className="ticket-history product-view" aria-labelledby="product-view-title" onCancel={onClose}>
      <div className="history-header">
        <h2 id="product-view-title"><History aria-hidden="true" /> View Product</h2>
        <button type="button" aria-label="Close" onClick={onClose}><X size={30} /></button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <div className="history-person">
            <span className="customer-initials"><ProductIcon name={item.name} /></span>
            <h2>{item.name}</h2>
          </div>
        </div>
        <details open>
          <summary>
            <div className="job-heading">
              <strong><Package aria-hidden="true" />Product details</strong>
            </div>
            <ChevronDown className="history-chevron" size={18} aria-hidden="true" />
          </summary>
          <div className="history-info">
            <dl>
              <div><dt>HSN / SAC Code</dt><dd>{codeLabel(item)}</dd></div>
            </dl>
            {item.description && <dl><div><dt>Description</dt><dd>{item.description}</dd></div></dl>}
          </div>
        </details>
      </div>
    </dialog>
  )
}

function ProductRow({ item, number, onView, onEdit, onDelete }) {
  const handlers = { view: onView, edit: onEdit, delete: onDelete }
  return (
    <article className="master-record">
      <span className="master-number">{String(number).padStart(2, '0')}</span>
      <div className="ticket-person">
        <span className="row-avatar"><ProductIcon name={item.name} /></span>
        <h3>{item.name}</h3>
      </div>
      <span className="master-code">{item.classificationCode ? codeLabel(item) : '—'}</span>
      <RowMenu name={item.name} menuLabel="Product actions" actions={actions}
        onChoose={action => handlers[action](item)} />
    </article>
  )
}

export default function ProductMaster() {
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision(n => n + 1)
  const layout = useView('master-data')
  const [sort, setSort] = useState('Name A–Z')
  const [query, setQuery] = useState('')
  const [record, setRecord] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [page, setPage] = useState(1)
  const term = query.trim().toLowerCase()
  const { data, error, retry } = useRead('/products/search', {
    revision, params: { term, descending: sort === 'Name Z–A', batch: page }, delay: term ? 110 : 0,
  })
  const { rows: matches = [], total = 0 } = data ?? {}
  const number = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  if (data && number !== page) setPage(number)
  const offset = (number - 1) * pageSize

  return (
    <div className="tickets ticket-page product-master" data-active="true">
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>Master Data</h1>
          <DirectorySearch label="Search products" placeholder="Product name or code" value={query}
            onChange={value => { setQuery(value); setPage(1) }} />
          <button className="primary" aria-haspopup="dialog" onClick={() => setRecord({})}>
            <Plus size={17} /> Add Product
          </button>
        </div>
      </section>
      <section className="panel results" data-view={layout.view} aria-label="Products">
        <div className="history-title">
          <h2>All products <span role="status">{total}</span></h2>
          <div className="record-tools">
            <SortBy
              ariaLabel="Sort products"
              sorts={{ 'Name A–Z': 'Name A–Z', 'Name Z–A': 'Name Z–A' }}
              defaultValue="Name A–Z"
              value={sort}
              onChange={next => { setSort(next); setPage(1) }}
            />
            <ViewToggle {...layout} listFirst />
          </div>
        </div>
        <div className="ticket-rows">
          {layout.view === 'list' && (
            <div className="ticket-columns">
              <span>S. No.</span><span>Product name</span><span>HSN / SAC Code</span>
              <span>Actions</span>
            </div>
          )}
          {matches.map((item, index) => (
            <ProductRow key={item.id} item={item} number={offset + index + 1}
              onView={setViewing} onEdit={setRecord} onDelete={setDeleting} />
          ))}
        </div>
        {error && <div role="alert" className="line panel">{error} <button onClick={retry}>Retry</button></div>}
        {!data && !error && <p role="status">Loading…</p>}
        {data && !total && <p className="empty-history">No matches</p>}
        <CustomerPages label="Product pages" item="product" size={pageSize} chevrons prefix="Showing "
          directory={{ page: number, total, goTo: setPage }} />
      </section>
      {viewing && <ProductView item={viewing} onClose={() => setViewing(null)} />}
      {deleting && (
        <DeleteDialog
          kind="product"
          onClose={() => setDeleting(null)}
          onDelete={() => request(productPath + '/' + deleting.id, {
            method: 'DELETE',
            headers: productHeaders(deleting),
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
    </div>
  )
}
