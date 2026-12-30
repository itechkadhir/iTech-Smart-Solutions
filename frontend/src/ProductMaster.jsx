import { useLayoutEffect, useRef, useState } from 'react'
import {
  Barcode, Cctv, Check, FileSpreadsheet, ChevronDown, Eye, History, Keyboard, Laptop, Monitor, Mouse,
  Package, PackagePlus, Pencil, Plus, Printer, Router, Trash2, Wrench, X,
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

const catalogs = [
  { key: 'products', title: 'Product', icon: Package, code: 'HSN / SAC' },
  { key: 'services', title: 'Service', icon: Wrench, code: 'SAC' },
]
const actions = title => [
  { key: 'view', label: 'View ' + title, icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Archive', icon: Trash2 },
]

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

function MasterForm({ catalog, choices, record, onClose, onSaved }) {
  const { close, markChanged } = useDiscardGuard(onClose)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const { title, icon: SymbolIcon, code } = catalog
  const service = catalog.key === 'services'
  const Icon = record.id ? Pencil : service ? Wrench : PackagePlus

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
      const path = '/' + catalog.key
      await request(record.id ? path + '/' + record.id : path, {
        method: record.id ? 'PUT' : 'POST',
        headers: productHeaders(record),
        body: JSON.stringify({
          ...Object.fromEntries(form),
          ...(record.id && { editClassification: true }),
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
        <h2 id="product-title">{record.id ? 'Edit' : 'Add'} {title}</h2>
        <button type="button" aria-label="Close" disabled={saving} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={save} onChangeCapture={markChanged}>
        <div className="ticket-fields">
          <fieldset className="ticket-section" disabled={saving} aria-labelledby="product-details-title">
            <h3 className="full" id="product-details-title"><SymbolIcon size={18} /> {title} details</h3>
            <label className="full">
              {title} name
              <input
                name="name"
                placeholder={'Enter ' + title.toLowerCase() + ' name'}
                data-initial-focus
                maxLength={255}
                defaultValue={record.name}
              />
            </label>
            {!service && <label className="full">Brand Name
              <input name="brand" maxLength={255} defaultValue={record.brand ?? ''} />
            </label>}
            <label className={service ? 'full' : undefined}>Department
              <span className="master-choice">
                <input name="department" list="product-departments" placeholder="Select department"
                  maxLength={100} defaultValue={record.department} />
                <ChevronDown size={17} aria-hidden="true" />
              </span>
              <datalist id="product-departments">{choices.map(value => <option key={value} value={value} />)}</datalist>
            </label>
            {!service && <label>Group (optional)
              <span className="master-choice">
                <input name="productGroup" list="product-groups" placeholder="Select group"
                  maxLength={100} defaultValue={record.productGroup} />
                <ChevronDown size={17} aria-hidden="true" />
              </span>
              <datalist id="product-groups">{groups.map(value => <option key={value} value={value} />)}</datalist>
            </label>}
          </fieldset>
          <fieldset className="ticket-section" disabled={saving} aria-labelledby="product-code-title">
            <h3 className="full" id="product-code-title"><Barcode size={18} /> {code} details</h3>
            <label>Code type
              {service ? <input readOnly name="classificationType" value="SAC" /> : <span className="master-choice">
                <select name="classificationType" defaultValue={record.classificationType ?? 'HSN'}>
                  <option>HSN</option><option>SAC</option>
                </select>
                <ChevronDown size={17} aria-hidden="true" />
              </span>}
            </label>
            <label>{code} code
              <input name="classificationCode" defaultValue={record.classificationCode ?? ''} inputMode="numeric"
                pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}" placeholder="Enter 4, 6 or 8 digits" title="Enter 4, 6 or 8 digits." />
            </label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="ticket-footer">
          <button type="button" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={saving}>
            <Check size={17} /> {saving ? 'Saving…' : record.id ? 'Save changes' : 'Add ' + title.toLowerCase()}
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

function ProductView({ catalog, item, onClose }) {
  const { title, icon, code } = catalog
  const service = catalog.key === 'services'
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [])

  return (
    <dialog ref={dialog} className="ticket-history product-view" aria-labelledby="product-view-title" onCancel={onClose}>
      <div className="history-header">
        <h2 id="product-view-title"><History aria-hidden="true" /> View {title}</h2>
        <button type="button" aria-label="Close" onClick={onClose}><X size={30} /></button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <div className="history-person">
            <span className="customer-initials">{service ? <Wrench aria-hidden="true" /> : <ProductIcon name={item.name} />}</span>
            <h2>{item.name}</h2>
          </div>
        </div>
        <ProductSection icon={icon} title={title + ' details'}>
          <dl>
            <div><dt>Department</dt><dd>{item.department || '—'}</dd></div>
            {!service && item.brand && <div><dt>Brand Name</dt><dd>{item.brand}</dd></div>}
            {!service && <div><dt>Group</dt><dd>{item.productGroup || '—'}</dd></div>}
          </dl>
          {item.description && <dl><div><dt>Description</dt><dd>{item.description}</dd></div></dl>}
        </ProductSection>
        <ProductSection icon={Barcode} title={code + ' details'}>
          <dl>
            <div><dt>Code type</dt><dd>{item.classificationType || (item.classificationCode ? 'Confirm type' : '—')}</dd></div>
            <div><dt>{code} code</dt><dd>{item.classificationCode || 'Not configured'}</dd></div>
          </dl>
        </ProductSection>
      </div>
    </dialog>
  )
}

function ProductRow({ catalog, item, number, onView, onEdit, onDelete }) {
  const handlers = { view: onView, edit: onEdit, delete: onDelete }
  return (
    <article className="master-record">
      <span className="master-number">{String(number).padStart(2, '0')}</span>
      <div className="ticket-person">
        <h3>{item.name}</h3>
      </div>
      <span className="master-department">{item.department || '—'}</span>
      {catalog.key === 'products' && <span className="master-group">{item.productGroup || '—'}</span>}
      <span className="master-code" title={codeLabel(item)}>{item.classificationCode || '—'}</span>
      <RowMenu name={[item.name, item.department].filter(Boolean).join(' · ')} menuLabel={catalog.title + ' actions'} actions={actions(catalog.title)}
        onChoose={action => handlers[action](item)} />
    </article>
  )
}

export default function ProductMaster() {
  const [catalog, setCatalog] = useState(catalogs[0])
  const service = catalog.key === 'services'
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
  const { data, error, retry } = useRead('/' + catalog.key + '/search', {
    revision, params: { term, department, includeCounts: true, catalogOrder: !sort, descending: sort === 'Name Z–A', batch: page }, delay: term ? 110 : 0,
  })
  const { rows: matches = [], total = 0 } = data ?? {}
  const choices = [...new Set([...departments, ...(data?.departments ?? []), department].filter(Boolean))]
  const number = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  if (data && number !== page) setPage(number)
  const offset = (number - 1) * pageSize

  function switchCatalog(next) {
    if (catalog === next) return
    setCatalog(next)
    setQuery('')
    setSort('')
    setDepartment('')
    setNotice('')
    setPage(1)
  }

  return (
    <div className="tickets ticket-page product-master" data-active="true" data-catalog={catalog.key}>
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>Master Data</h1>
          <DirectorySearch label={'Search ' + catalog.key} placeholder={service ? 'Search by service or SAC code' : 'Search by product or code'} value={query}
            onChange={value => { setQuery(value); setPage(1) }} />
          <button className="secondary master-import-button" aria-haspopup="dialog" onClick={() => setImporting(true)}>
            <FileSpreadsheet size={17} /> Import Excel
          </button>
          <button className="primary" aria-haspopup="dialog" onClick={() => setRecord({ department })}>
            <Plus size={17} /> Add {catalog.title}
          </button>
        </div>
      </section>
      {notice && <div className="line panel master-notice" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}><X size={16} /></button></div>}
      <section className="panel results" data-view={layout.view} aria-label={catalog.title + 's'}>
        <div className="history-title">
          <div className="master-tabs" role="tablist" aria-label="Master Data">
            {catalogs.map(tab => (
              <button key={tab.key} id={'master-' + tab.key} role="tab" aria-controls="master-panel"
                aria-selected={tab === catalog} tabIndex={tab === catalog ? 0 : -1}
                onClick={() => switchCatalog(tab)}
                onKeyDown={event => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const next = event.key === 'Home' ? catalogs[0] : event.key === 'End' ? catalogs[1]
                    : catalogs.find(item => item !== tab)
                  switchCatalog(next)
                  document.getElementById('master-' + next.key).focus()
                }}>
                <tab.icon size={19} aria-hidden="true" />{tab.title}s
                <span>{data?.[tab.key] ?? '…'}</span>
              </button>
            ))}
          </div>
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
              ariaLabel={'Sort ' + catalog.key}
              sorts={{ '': 'Catalog order', 'Name A–Z': 'Name A–Z', 'Name Z–A': 'Name Z–A' }}
              value={sort}
              onChange={next => { setSort(next); setPage(1) }}
            />
            <ViewToggle {...layout} listFirst />
          </div>
        </div>
        <div className="ticket-rows" role="tabpanel" id="master-panel" aria-labelledby={'master-' + catalog.key}>
          {layout.view === 'list' && (
            <div className="ticket-columns">
              <span>S. No.</span><span>{catalog.title} name</span><span>Department</span>
              {!service && <span>Group</span>}<span>{catalog.code} code</span>
              <span>Actions</span>
            </div>
          )}
          {matches.map((item, index) => (
            <ProductRow key={item.id} catalog={catalog} item={item} number={offset + index + 1}
              onView={setViewing} onEdit={setRecord} onDelete={setDeleting} />
          ))}
        </div>
        {error && <div role="alert" className="line panel">{error} <button onClick={retry}>Retry</button></div>}
        {!data && !error && <p role="status">Loading…</p>}
        {data && !total && <p className="empty-history">No matches</p>}
        <CustomerPages label={catalog.title + ' pages'} item={catalog.title.toLowerCase()} size={pageSize} chevrons prefix="Showing "
          directory={{ page: number, total, goTo: setPage }} />
      </section>
      {viewing && <ProductView catalog={catalog} item={viewing} onClose={() => setViewing(null)} />}
      {importing && <ProductImport catalog={catalog} onClose={() => setImporting(false)} onSaved={({ imported, skipped }) => {
        setImporting(false)
        setNotice(`Imported ${imported} ${catalog.key}. Skipped ${skipped}.`)
        setQuery('')
        setDepartment('')
        setPage(1)
        reload()
      }} />}
      {deleting && <ArchiveProduct catalog={catalog} item={deleting} onClose={() => setDeleting(null)} onSaved={reload} />}
      {record && (
        <MasterForm
          catalog={catalog}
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

function ArchiveProduct({ catalog, item, onClose, onSaved }) {
  const label = catalog.title.toLowerCase()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function archive() {
    setBusy(true)
    try {
      await request('/' + catalog.key + '/' + item.id, {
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
    <CustomerDialog title={'Archive ' + label + '?'} icon={Trash2} className="delete-customer" saving={busy} onClose={onClose}>
      <div className="delete-customer-body">
        <p>Archive <strong>{[item.name, item.department].filter(Boolean).join(' · ')}</strong>?
          Saved documents will keep their details.</p>
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button data-initial-focus disabled={busy} onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={archive}>Archive {label}</button>
        </div>
      </div>
    </CustomerDialog>
  )
}
