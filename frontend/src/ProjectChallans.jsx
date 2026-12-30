import { productDescription } from '../../shared/recordOptions.mjs'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Box, Check, ClipboardList, Download, Ellipsis, Eye, History, LockKeyhole, Pencil, Plus,
  Printer, Search, Truck,
} from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import CustomerPages from './CustomerPages.jsx'
import { Filters, SortBy, ViewToggle, useRecordMenu, useView } from './RecordTools.jsx'
import { useRead } from './useRecords.js'
import { currency } from './reportAmounts.js'
import ProjectDelivery from './ProjectDelivery.jsx'
import './ProjectChallans.css'

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const sorts = { '': 'Newest first', oldest: 'Oldest first', status: 'Status', amount: 'Highest amount' }
const columns = ['Challan No.', 'Delivery date', 'Product', 'Qty', 'Amount (₹)', 'Status', 'Actions']
const pageSize = 10

function Actions({ row, open, path }) {
  const { panel, button, id } = useRecordMenu()
  const pdf = path + '/pdf?key=' + row.key + '&revision=' + row.revision
  const choose = callback => {
    panel.current.hidePopover()
    callback()
  }
  return <>
    <button type="button" ref={button} className="dc-more" aria-label={'Actions for ' + row.number}
      aria-expanded="false" popoverTarget={id}><Ellipsis /></button>
    <div ref={panel} id={id} className="record-menu dc-menu" popover="auto">
      <button onClick={() => choose(() => open(row.key, true))}><Eye />View challan</button>
      {row.status === 'Draft' && <button onClick={() => choose(() => open(row.key))}>
        <Pencil />{row.locked ? 'Continue signing' : 'Edit challan'}</button>}
      <button onClick={() => choose(() => window.open(pdf, '_blank', 'noopener'))}><Printer />Preview / Print</button>
      <button onClick={() => choose(() => window.open(pdf + '&download=1', '_blank', 'noopener'))}><Download />Export PDF</button>
    </div>
  </>
}

function Progress({ progress, quotes }) {
  if (!progress.length) return null
  const count = progress.reduce((n, item) => n + item.delivered, 0)
  const complete = progress.every(item => item.delivered >= item.ordered)
  return <section className="dc-box dc-progress">
    <h3><Box />Delivery progress<span className="dc-pill">
      {complete ? 'Full delivery' : count ? 'Partial delivery' : 'Awaiting delivery'}
    </span></h3>
    {progress.map(p => <div className="dc-track" key={p.line}>
      <strong>{productDescription(p)}{quotes.length > 1 && p.quotation && ' · ' + p.quotation}</strong>
      <progress value={p.delivered} max={p.ordered} aria-label={productDescription(p)} />
      <span>{p.delivered} of {p.ordered} delivered</span>
      <span>{Math.max(0, p.ordered - p.delivered)} remaining</span>
    </div>)}
    <small>Draft quantities are excluded.</small>
  </section>
}

function Directory({ data, open, path, onClose }) {
  const { challan: d, quotes, rows, progress } = data
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState({ sort: '' })
  const [page, goTo] = useState(1)
  const layout = useView('project-challans')
  const update = changes => { setOptions(changes); goTo(1) }
  const term = query.trim().toLowerCase()
  const filtered = rows.filter(row =>
    (!options.statuses?.length || options.statuses.includes(row.status)) &&
    [row.number, row.quotation, ...row.items.flatMap(p => [productDescription(p), p.serial])]
      .some(s => s.toLowerCase().includes(term)))
  if (options.sort === 'oldest') filtered.reverse()
  if (options.sort === 'status') filtered.sort((a, b) => a.status.localeCompare(b.status))
  if (options.sort === 'amount') filtered.sort((a, b) => b.total - a.total)
  const initials = d.customer.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
  const current = Math.min(page, Math.ceil(filtered.length / pageSize) || 1)
  return <CustomerDialog title="Delivery Challan History" icon={History} className="project-dc dc-directory"
    onClose={onClose} headerActions={<button className="dc-primary" onClick={() => open('new')}><Plus />New Delivery Challan</button>}>
    <div className="dc-body">
      <div className="dc-box dc-summary">
        <div className="dc-customer"><span>{initials || '—'}</span><strong>{d.customer.name || 'Unnamed customer'}</strong></div>
        <div>Project<strong>{d.project}</strong></div>
        <div>Ticket Number<strong>{d.ticketId}</strong></div>
        <div>Quotation<strong>{quotes.map(q => q.number).join(', ') || '—'}</strong></div>
      </div>
      <Progress progress={progress} quotes={quotes} />
      <section className="dc-box dc-directory-list">
        <div className="dc-tools">
          <h3><ClipboardList />All challans <span className="dc-pill">{rows.length}</span></h3>
          <div className="dc-search"><Search /><input type="search" value={query} aria-label="Search challans"
            placeholder="Search challan number or product" onChange={e => { setQuery(e.target.value); goTo(1) }} /></div>
          <div className="record-tools">
            <Filters groups={{ statuses: ['Draft', 'Signed'] }} options={options} onChange={update} />
            <SortBy sorts={sorts} value={options.sort} onChange={sort => update({ ...options, sort })} />
            <ViewToggle {...layout} listFirst />
          </div>
        </div>
        <div className="dc-records" data-layout={layout.view}>
          <div className="dc-columns">{columns.map(name => <b key={name}>{name}</b>)}</div>
          {filtered.slice((current - 1) * pageSize, current * pageSize).map(row => (
            <article key={row.key}>
              <div><button className="dc-number" onClick={() => open(row.key, true)}>{row.number}</button></div>
              <div>{day.format(new Date(row.date))}</div>
              <div>{row.items.map(productDescription).join(', ')}</div>
              <div data-label="Qty">{row.items.reduce((n, item) => n + Number(item.quantity), 0)}</div>
              <div data-label="Amount">{currency.format(row.total / 100)}</div>
              <div><span className="dc-pill" data-status={row.status}>{row.status === 'Signed' && <Check />}{row.status}</span></div>
              <div><Actions row={row} open={open} path={'/api' + path} /></div>
            </article>
          ))}
        </div>
        {!filtered.length && <p>{rows.length ? 'No matching challans.' : 'No delivery challans yet.'}</p>}
        <CustomerPages directory={{ page: current, total: filtered.length, goTo }} size={pageSize} item="challan"
          label="Delivery challan pages" chevrons />
      </section>
    </div>
    <footer className="dc-footer"><span><LockKeyhole />Signed challans are read-only.</span><button onClick={onClose}>Close</button></footer>
  </CustomerDialog>
}

export default function ProjectChallans({ id, onClose }) {
  const path = '/tickets/' + encodeURIComponent(id) + '/challan'
  const [screen, setScreen] = useState({ key: '', version: 0 })
  const { data, error, retry } = useRead(path + (screen.key && screen.key !== 'new' ? '?key=' + screen.key : ''),
    { revision: screen.version })
  const open = (key, readOnly = false) => setScreen({ key, readOnly, version: screen.version + 1 })
  return createPortal(
    <div className="tickets" onCancel={e => e.stopPropagation()}>
      {!data ? <CustomerDialog title="Delivery Challan" icon={Truck} className="project-dc" onClose={onClose}>
        <div className="dc-body">{error ? <p role="alert">{error} <button onClick={retry}>Retry</button></p> : 'Opening challans…'}</div>
      </CustomerDialog> : screen.key ?
        <ProjectDelivery initial={data} path={path} history={() => open('')} readOnly={screen.readOnly} onClose={onClose} /> :
        <Directory data={data} open={open} path={path} onClose={onClose} />}
    </div>, document.body)
}
