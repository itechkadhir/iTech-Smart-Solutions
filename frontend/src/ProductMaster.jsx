import { useLayoutEffect, useRef, useState } from 'react'
import {
  Barcode, Cctv, Check, FileSpreadsheet, ChevronDown, Eye, History, Keyboard, Laptop, Monitor, Mouse,
  Package, PackagePlus, Pencil, Plus, Printer, Router, Trash2, X,
} from 'lucide-react'
import { SortBy, useView, ViewToggle } from './RecordTools.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import CustomerPages from './CustomerPages.jsx'
import { RowMenu } from './RecordActions.jsx'
import { request, useRead } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { recordPageSize as pageSize } from '../../shared/recordOptions.mjs'
import './NewTicket.css'
import './TicketCreate.css'
import './TicketHistory.css'
import ProductImport from './ProductImport.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import './ProductMaster.css'

const departments = ['IT', 'Telecom', 'Electrical', 'Security', 'Audio Video', 'Retail']
const groups = ['Computers', 'Printers and Copiers', 'Server', 'Networking Products']

const actions = [
  { key: 'view', label: 'View Product', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Archive', icon: Trash2 },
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

function MasterForm({ choices, record, onClose, onSaved }) {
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
    setSaving(true)
    setError('')
    try {
      await request(record.id ? productPath + '/' + record.id : productPath, {
        method: record.id ? 'PUT' : 'POST',
        headers: productHeaders(record),
        body: JSON.stringify({
          ...Object.fromEntries(form),
          ...(!record.id && { description: '', displayOrder: 0, active: true }),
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
            <label className="full">
              Product name
              <input
                name="name"
                placeholder="Enter product name"
                required
                data-initial-focus
                maxLength={255}
                defaultValue={record.name}
              />
            </label>
            <label>Department
              <span className="master-choice">
                <input required name="department" list="product-departments" placeholder="Select department"
                  maxLength={100} defaultValue={record.department} />
                <ChevronDown size={17} aria-hidden="true" />
              </span>
              <datalist id="product-departments">{choices.map(value => <option key={value} value={value} />)}</datalist>
            </label>
            <label>Group (optional)
              <span className="master-choice">
                <input name="productGroup" list="product-groups" placeholder="Select group"
                  maxLength={100} defaultValue={record.productGroup} />
                <ChevronDown size={17} aria-hidden="true" />
              </span>
              <datalist id="product-groups">{groups.map(value => <option key={value} value={value} />)}</datalist>
            </label>
          </fieldset>
          <fieldset className="ticket-section" disabled={saving} aria-labelledby="product-code-title">
            <h3 className="full" id="product-code-title"><Barcode size={18} /> HSN / SAC details</h3>
            <label>Code type
              <span className="master-choice">
                <select name="classificationType" required defaultValue={record.classificationType ?? 'HSN'}>
                  <option>HSN</option><option>SAC</option>
                </select>
                <ChevronDown size={17} aria-hidden="true" />
              </span>
            </label>
            <label>HSN / SAC code
              <input name="classificationCode" defaultValue={record.classificationCode ?? ''} inputMode="numeric"
                required pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}" placeholder="Enter 4, 6 or 8 digits" title="Enter 4, 6 or 8 digits." />
            </label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="ticket-footer">
          <button type="button" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={saving}>
            <Check size={17} /> {saving ? 'Saving…' : record.id ? 'Save changes' : 'Add product'}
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

function ProductSection({ icon: Icon, title, children }) {
  return (
    <details open>
      <summary>
        <strong><Icon aria-hidden="true" />{title}</strong>
        <ChevronDown className="history-chevron" size={18} aria-hidden="true" />
      </summary>
      <div className="history-info">{children}</div>
    </details>
  )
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
        <ProductSection icon={Package} title="Product details">
          <dl>
            <div><dt>Department</dt><dd>{item.department || '—'}</dd></div>
            <div><dt>Group</dt><dd>{item.productGroup || '—'}</dd></div>
          </dl>
          {item.description && <dl><div><dt>Description</dt><dd>{item.description}</dd></div></dl>}
        </ProductSection>
        <ProductSection icon={Barcode} title="HSN / SAC details">
          <dl>
            <div><dt>Code type</dt><dd>{item.classificationType || (item.classificationCode ? 'Confirm type' : '—')}</dd></div>
            <div><dt>HSN / SAC code</dt><dd>{item.classificationCode || 'Not configured'}</dd></div>
          </dl>
        </ProductSection>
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
        <h3>{item.name}</h3>
      </div>
      <span className="master-department">{item.department || '—'}</span>
      <span className="master-group">{item.productGroup || '—'}</span>
      <span className="master-code" title={codeLabel(item)}>{item.classificationCode || '—'}</span>
      <RowMenu name={[item.name, item.department].filter(Boolean).join(' · ')} menuLabel="Product actions" actions={actions}
        onChoose={action => handlers[action](item)} />
    </article>
  )
}

export default function ProductMaster() {
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision(n => n + 1)
  const layout = useView('master-data')
  const [sort, setSort] = useState('')
  const [department, setDepartment] = useState('')
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [record, setRecord] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [page, setPage] = useState(1)
  const term = query.trim().toLowerCase()
  const { data, error, retry } = useRead('/products/search', {
    revision, params: { term, department, catalogOrder: !sort, descending: sort === 'Name Z–A', batch: page }, delay: term ? 110 : 0,
  })
  const { rows: matches = [], total = 0 } = data ?? {}
  const choices = [...new Set([...departments, ...(data?.departments ?? []), department].filter(Boolean))]
  const number = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  if (data && number !== page) setPage(number)
  const offset = (number - 1) * pageSize

  return (
    <div className="tickets ticket-page product-master" data-active="true">
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>Master Data</h1>
          <DirectorySearch label="Search products" placeholder="Search by product or code" value={query}
            onChange={value => { setQuery(value); setPage(1) }} />
          <button className="secondary master-import-button" aria-haspopup="dialog" onClick={() => setImporting(true)}>
            <FileSpreadsheet size={17} /> Import Excel
          </button>
          <button className="primary" aria-haspopup="dialog" onClick={() => setRecord({ department })}>
            <Plus size={17} /> Add Product
          </button>
        </div>
      </section>
      {notice && <div className="line panel master-notice" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}><X size={16} /></button></div>}
      <section className="panel results" data-view={layout.view} aria-label="Products">
        <div className="history-title">
          <h2>All products <span role="status">{total}</span></h2>
          <div className="record-tools">
            <div className="record-sort">
              <b>{department || 'All departments'}</b><ChevronDown size={15} aria-hidden="true" />
              <select aria-label="Filter by department" value={department}
                onChange={e => { setDepartment(e.target.value); setPage(1) }}>
                <option value="">All departments</option>
                {choices.map(value => <option key={value}>{value}</option>)}
              </select>
            </div>
            <SortBy
              ariaLabel="Sort products"
              sorts={{ '': 'Catalog order', 'Name A–Z': 'Name A–Z', 'Name Z–A': 'Name Z–A' }}
              value={sort}
              onChange={next => { setSort(next); setPage(1) }}
            />
            <ViewToggle {...layout} listFirst />
          </div>
        </div>
        <div className="ticket-rows">
          {layout.view === 'list' && (
            <div className="ticket-columns">
              <span>S. No.</span><span>Product name</span><span>Department</span>
              <span>Group</span><span>HSN / SAC code</span>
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
      {importing && <ProductImport onClose={() => setImporting(false)} onSaved={({ imported, skipped }) => {
        setImporting(false)
        setNotice(`Imported ${imported} products. Skipped ${skipped}.`)
        setQuery('')
        setDepartment('')
        setPage(1)
        reload()
      }} />}
      {deleting && <ArchiveProduct item={deleting} onClose={() => setDeleting(null)} onSaved={reload} />}
      {record && (
        <MasterForm
          choices={choices}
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

function ArchiveProduct({ item, onClose, onSaved }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function archive() {
    setBusy(true)
    try {
      await request(productPath + '/' + item.id, {
        method: 'DELETE', headers: productHeaders(item), body: '{}',
      })
      onClose()
      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <CustomerDialog title="Archive product?" icon={Trash2} className="delete-customer" saving={busy} onClose={onClose}>
      <div className="delete-customer-body">
        <p>Archive <strong>{[item.name, item.department].filter(Boolean).join(' · ')}</strong>?
          Saved documents will keep their details.</p>
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button data-initial-focus disabled={busy} onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={archive}>Archive product</button>
        </div>
      </div>
    </CustomerDialog>
  )
}
