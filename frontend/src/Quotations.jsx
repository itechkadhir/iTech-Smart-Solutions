import { useEffect, useRef, useState } from 'react'
import { Check, Download, Eye, FileText, Pencil, Plus, Printer, Trash2, X } from 'lucide-react'
import {
  money, quotationAmounts, quotationDate, quotationLine, quotationNumber,
} from '../../shared/reports/quotation.mjs'
import useDraftNavigation from './useDraftNavigation.js'
import DirectorySearch from './DirectorySearch.jsx'
import Pagination from './Pagination.jsx'
import { DeleteDialog, RowMenu } from './RecordActions.jsx'
import QuotationEditor, { QuotationCustomerResults } from './QuotationEditor.jsx'
import { newReportProduct } from './reportPricing.js'
import { request, useRead } from './useRecords.js'
import { useRecordPage } from './usePages.js'
import './Quotations.css'

const actions = [
  { key: 'view', label: 'View', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

function SavedQuotation({ quote }) {
  return (
    <section className="ticket-section">
      <div className="line full">
        <h3>{quote.name}</h3>
        <small>{quotationDate(quote.created)}</small>
      </div>
      <p className="full">{[quote.mobile, quote.email, quote.address].filter(Boolean).join(' · ')}</p>
      {quote.subject && <p className="full"><strong>Subject</strong> {quote.subject}</p>}
      {quote.reference && <p><strong>Reference</strong> {quote.reference}</p>}
      {quote.validUntil && <p><strong>Valid until</strong> {quotationDate(Date.parse(quote.validUntil))}</p>}
      {quote.products.map((line, index) => {
        const amounts = quotationLine(line)
        return (
          <div className="quote-saved full" key={index}>
            <div className="line">
              <strong>{line.name}</strong>
              <strong>{money(amounts.total)}</strong>
            </div>
            <p>
              Unit price {money(amounts.price)} · SGST {line.sgst}% · CGST {line.cgst}% ·
              {' '}{line.quantity} × {money(amounts.inclusive)} incl. tax
            </p>
          </div>
        )
      })}
    </section>
  )
}

function Totals({ products }) {
  const totals = quotationAmounts(products)
  return (
    <section className="ticket-section">
      <div className="line full quote-totals" aria-live="polite">
        <small>Subtotal {totals ? money(totals.base) : '—'}</small>
        <small>SGST {totals ? money(totals.sgst) : '—'}</small>
        <small>CGST {totals ? money(totals.cgst) : '—'}</small>
        <strong>Grand total {totals ? money(totals.total) : '—'}</strong>
      </div>
    </section>
  )
}

function editDraft(quote) {
  return {
    ...quote,
    validUntil: quote.validUntil || '',
    products: quote.products.map((line, index) => ({ ...line, id: index + 1 })),
  }
}

function QuotationDialog({ id, mode, customer, onClose, onSaved }) {
  const dialog = useRef(null)
  const { data, error, retry } = useRead('/quotations/' + id, { enabled: Boolean(id) })
  const [initial] = useState(() => id ? null : ({
    requestId: crypto.randomUUID(),
    name: '', mobile: '', email: '', address: '',
    ...customer,
    subject: '', reference: '', validUntil: '',
    products: [newReportProduct(1)],
  }))
  const [changes, setDraft] = useState(null)
  const [saved, setSaved] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const original = initial || (mode === 'edit' && data ? editDraft(data) : null)
  const draft = changes || original
  const quote = saved || (mode === 'view' ? data : null)
  const editing = Boolean(draft && !saved)
  const title = editing && !id ? 'Create Quotation'
    : mode === 'edit' && !saved ? 'Edit quotation ' + quotationNumber(id)
    : 'Quotation ' + quotationNumber(quote?.id || id)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dirty() {
    return editing && changes && JSON.stringify(changes) !== JSON.stringify(original)
  }

  function canClose() {
    return !busy && (!dirty() || window.confirm('Discard unsaved quotation changes?'))
  }

  function close(event) {
    event.preventDefault()
    if (canClose()) onClose()
  }

  useDraftNavigation(dialog, onClose, canClose, () => busy || dirty())

  async function submit(event) {
    event.preventDefault()
    if (busy || (!editing && !quote)) return
    if (editing && !draft.name.trim()) {
      setMessage('Enter a customer name.')
      return
    }
    const action = event.nativeEvent.submitter?.value || 'save'
    const viewer = action === 'print' && window.open('', '_blank')
    if (action === 'print' && !viewer) {
      setMessage('Allow pop-ups to print the quotation.')
      return
    }
    setMessage('')
    setBusy(true)
    try {
      let record = quote
      if (editing) {
        const headers = { 'Content-Type': 'application/json' }
        if (id) headers['X-Record-Version'] = data.editVersion
        record = await request(id ? '/quotations/' + id : '/quotations', {
          method: id ? 'PUT' : 'POST',
          headers,
          body: JSON.stringify(draft),
        })
        setSaved(record)
        onSaved()
      }
      if (action === 'save') return
      const { createQuotationPdf } = await import('./reportPdf.js')
      const pdf = await createQuotationPdf(record)
      if (viewer) await pdf.print(viewer)
      else await pdf.download(quotationNumber(record.id) + '.pdf')
    } catch (err) {
      if (viewer) viewer.close()
      setMessage(err.message || 'Could not complete this action. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      className="new-ticket quotation-dialog"
      aria-labelledby="quotation-title"
      ref={dialog}
      onCancel={close}
    >
      <div className="ticket-heading">
        <span className="ticket-symbol"><FileText size={21} /></span>
        <h2 id="quotation-title">{title}</h2>
        <button type="button" onClick={close} disabled={busy} aria-label="Close"><X size={20} /></button>
      </div>
      <form onSubmit={submit}>
        <div key={quote?.id} className="ticket-fields" inert={busy}>
          {editing && <QuotationEditor draft={draft} onChange={setDraft} />}
          {quote && <SavedQuotation quote={quote} />}
          {error && <button type="button" onClick={retry}>{error} Retry</button>}
          {!editing && !quote && !error && <p role="status">Loading quotation…</p>}
          {(editing || quote) && <Totals products={(quote || draft).products} />}
        </div>
        <div className="ticket-footer">
          {message && <p role="alert">{message}</p>}
          {busy ? <small role="status">Please wait…</small> : editing
            ? <small>Export and Print also save this quotation.</small>
            : saved && <small role="status">Quotation saved.</small>}
          {editing && (
            <button type="submit" value="save" className="primary" disabled={busy}>
              <Check size={16} /> {id ? 'Save changes' : 'Save quotation'}
            </button>
          )}
          {(editing || quote) && (
            <>
              <button type="submit" value="pdf" className="secondary" disabled={busy}>
                <Download size={16} /> Export PDF
              </button>
              <button type="submit" value="print" className="secondary" disabled={busy}>
                <Printer size={16} /> Print
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  )
}

function compactQuotationHint(width, style, placeholder) {
  const context = document.createElement('canvas').getContext('2d')
  context.font = style.fontSize + ' ' + style.fontFamily
  const fits = text => context.measureText(text).width <= width
  if (fits(placeholder)) return ''
  return ['Name, phone, #, product', 'Name, tel, #, product', 'Name,\u2009tel,\u2009#,\u2009item']
    .find(fits) || 'Search'
}

export default function Quotations() {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)
  const term = search.trim()
  const close = () => setSelected(null)
  const list = useRecordPage('/quotations/search', { params: { term }, delay: term ? 160 : 0 })

  return (
    <div className="tickets quotations">
      <h1>Quotation</h1>
      <section className="panel search-panel">
        <div className="line ticket-search-bar">
          <DirectorySearch
            label="Search quotations"
            compactHint={compactQuotationHint}
            placeholder="Name, phone, quote no. or product"
            value={search}
            onChange={setSearch}
          />
          <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => setSelected({ mode: 'create' })}>
            <Plus size={18} /> Create Quotation
          </button>
        </div>
        {term && (
          <section className="customer-matches quote-lookup" aria-label="Matching customers">
            <h3>Matching customers</h3>
            <QuotationCustomerResults
              term={term}
              startQuotation
              onPick={customer => setSelected({ mode: 'create', customer })}
            />
          </section>
        )}
      </section>
      <section className="panel results">
        <div className="history-title"><h2>Quotation history</h2></div>
        <Pagination label="Quotation pages" pagination={list.pagination} />
        {list.error && <button type="button" onClick={list.retry}>{list.error} Retry</button>}
        {list.loading && <p role="status">Loading quotations…</p>}
        {list.data && !list.records.length && (
          <p role="status">{term ? 'No matching quotations.' : 'No quotations yet.'}</p>
        )}
        {list.records.map(row => (
          <article className="line quote-row" key={row.id}>
            <div>
              <strong>{row.name}</strong>
              <p>{quotationNumber(row.id)} · {quotationDate(row.created)}</p>
            </div>
            <strong>{money(row.totalPaise)}</strong>
            <RowMenu
              name={quotationNumber(row.id)}
              menuLabel="Quotation actions"
              actions={actions}
              onChoose={mode => setSelected({ mode, row })}
            />
          </article>
        ))}
      </section>
      {selected?.mode === 'delete' ? (
        <DeleteDialog
          kind="quotation"
          onClose={close}
          onDelete={() => request('/quotations/' + selected.row.id, {
            method: 'DELETE',
            body: '{}',
            headers: { 'Content-Type': 'application/json', 'X-Record-Version': selected.row.editVersion },
          })}
          onDeleted={() => {
            close()
            list.retry()
          }}
        >
          This permanently deletes quotation <strong>{quotationNumber(selected.row.id)}</strong>
          {' '}for <strong>{selected.row.name}</strong>.
        </DeleteDialog>
      ) : selected && (
        <QuotationDialog
          id={selected.row?.id}
          mode={selected.mode}
          customer={selected.customer}
          onClose={close}
          onSaved={() => {
            if (selected.mode === 'create') {
              setSearch('')
              list.refresh()
            } else list.retry()
          }}
        />
      )}
    </div>
  )
}

