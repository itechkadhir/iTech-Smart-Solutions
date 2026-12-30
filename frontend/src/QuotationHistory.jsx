import { useLayoutEffect, useRef, useState } from 'react'
import { Download, Eye, FileText, Mail, Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import QuotationEmail from './QuotationEmail.jsx'
import { Box, CalendarDays, ChevronDown, History, IndianRupee, MapPin, X } from 'lucide-react'
import { contactFields, TicketFields } from './TicketFields.jsx'
import './TicketHistory.css'
import CustomerPages from './CustomerPages.jsx'
import DirectorySearch from './DirectorySearch.jsx'
import { SortBy, useView, ViewToggle } from './RecordTools.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import { RowMenu } from './RecordActions.jsx'
import { quotationOutput } from './quotationOutput.js'
import { request, useRead } from './useRecords.js'
import { earlierDraft, inr, quoteTotals } from './quotation.js'
import './QuotationHistory.css'

const day = value => new Date(value + 'T00:00:00').toLocaleDateString('en-GB', {
  year: 'numeric', month: 'short', day: '2-digit',
})

const outputActions = [
  { key: 'preview', label: 'Preview PDF', icon: Eye },
  { key: 'download', label: 'Export PDF', icon: Download },
  { key: 'print', label: 'Print', icon: Printer },
]

const actions = [
  { key: 'view', label: 'View Quotation', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'email', label: 'Send Email', icon: Mail },
  { key: 'delete', label: 'Delete', icon: Trash2 },
  ...outputActions.map(action => action.key === 'preview' ? { ...action, icon: FileText } : action),
]

const initialsFor = name => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
const addressFields = [...contactFields, ['gst', 'GSTIN']]

export function QuotationView({ selection, busy, error, onOutput, onClose }) {
  const { quote, totals } = selection
  const [email, setEmail] = useState(false)
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [])

  return (
    <dialog ref={dialog} className="ticket-history quotation-view" aria-labelledby="quotation-view-title" onCancel={onClose}>
      <div className="history-header">
        <h2 id="quotation-view-title"><History aria-hidden="true" /> View Quotation</h2>
        <button type="button" aria-label="Close" onClick={onClose}><X size={30} /></button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <div className="history-person">
            <span className="customer-initials" aria-hidden="true">{initialsFor(quote.name)}</span>
            <h2>{quote.name}</h2>
            <span className="history-count">{quote.items.length} {quote.items.length === 1 ? 'product' : 'products'}</span>
          </div>
        </div>
        <details open>
          <summary>
            <div className="job-heading">
              <strong data-long={quote.number.length > 9}><FileText />{quote.number}</strong>
              <time dateTime={quote.date}><CalendarDays />{day(quote.date)}</time>
              {quote.valid && <time dateTime={quote.valid}>Valid until {day(quote.valid)}</time>}
            </div>
            <ChevronDown className="history-chevron" size={18} />
          </summary>
          <div className="history-info">
            <div className="line history-request">
              <div>
                <h3>{quote.subject || 'Quotation details'}</h3>
                {quote.ticketId && <p>Ticket Number · {quote.ticketId} · {day(quote.ticketDate)}</p>}
                {quote.reference && quote.reference !== quote.ticketId && <p>Reference · {quote.reference}</p>}
              </div>
              <div className="ticket-output">
                {!selection.archived && <button type="button" className="secondary" disabled={busy} onClick={() => setEmail(true)}>
                  <Mail size={17} /> Send Email
                </button>}
                {outputActions.map(({ key, label, icon: Icon }) => (
                  <button key={key} type="button" className="secondary" disabled={busy}
                    onClick={() => onOutput({ ...selection, mode: key })}>
                    <Icon size={17} aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
              {error && <p role="alert">{error}</p>}
            </div>
            {totals.rows.map((item, index) => (
              <TicketFields key={item.id ?? index}
                title={<><Box />Product details{totals.rows.length > 1 && ' · ' + (index + 1)}</>}
                ticket={{ ...item, price: '₹' + item.price, tax: item.igst ? 'IGST 18%' : 'SGST ' + item.sgst + '% · CGST ' + item.cgst + '%',
                  amount: inr(item.gross) }}
                fields={[
                  ...(item.brand ? [['brand', 'Brand Name']] : []),
                  ['name', 'Product name'], ['quantity', 'Quantity'], ['price', item.inclusive ? 'Unit price incl. tax' : 'Unit price'],
                  ['tax', 'Tax'], ['amount', 'Amount incl. tax'], ['description', 'Description'],
                ]} />
            ))}
            <h3><IndianRupee />Amount details</h3>
            <dl className="quotation-amounts">
              {totals.summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
            <TicketFields ticket={quote} fields={addressFields} title={<><MapPin />Address details</>} />
            <TicketFields ticket={quote} fields={[['signer', 'Authorized signature']]} />
          </div>
        </details>
      </div>
      {email && <QuotationEmail selection={selection} onClose={() => setEmail(false)} />}
    </dialog>
  )
}

function EarlierVersions({ quote, onAction }) {
  const { data, error, retry } = useRead('/quotations/revisions', { params: { id: quote.id } })
  if (error) return <button onClick={retry}>Retry loading revisions</button>
  if (!data) return <span>Loading…</span>
  return data.earlier.slice().reverse().map(previous => {
    const totals = quoteTotals(previous)
    return (
      <button type="button" key={previous.number} onClick={() => onAction({
        mode: 'view', archived: true, quote: previous, totals,
      })}>
        {previous.number} · {totals.total} · {previous.response || 'Superseded'}
      </button>
    )
  })
}

function Entry({ record, onAction, busy }) {
  const [expanded, setExpanded] = useState(false)
  const quote = record.legacy ? earlierDraft(record.quote) : record.quote
  const totals = quoteTotals(quote)
  const issued = record.onCall && quote.emailedAt
  const options = actions.filter(action => action.key !== 'delete' || !(quote.issue || quote.response === 'Accepted'))
    .map(action => issued && action.key === 'edit' ? { ...action, key: 'revise', label: 'Revise Quotation' } : action)
  const initials = initialsFor(quote.name)

  return (
    <article>
      <div className="row-meta">
        <strong>{quote.number}</strong>
        {record.onCall && <div className="quote-response">
          {issued ? (
            <select aria-label={'Customer response for ' + quote.number} value={quote.response || 'Pending'}
              disabled={busy || ['Accepted', 'Superseded'].includes(quote.response)}
              onChange={event => onAction({ mode: 'response', quote, revision: record.revision, response: event.target.value })}>
              <option>Pending</option>
              <option>Accepted</option>
              <option>Not Accepted</option>
              {quote.response === 'Superseded' && <option>Superseded</option>}
            </select>
          ) : <span>Draft</span>}
          {quote.issue > 0 && <>
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              Earlier revisions ({quote.issue})
            </button>
            {expanded && <EarlierVersions quote={quote} onAction={onAction} />}
          </>}
        </div>}
      </div>
      <div className="ticket-person">
        <span className="row-avatar" aria-hidden="true">{initials}</span>
        <div><h3>{quote.name}</h3>{quote.mobile && <p>{quote.mobile}</p>}</div>
      </div>
      <div className="ticket-issue">{quote.subject || quote.reference || quote.items[0]?.name || '—'}</div>
      <time dateTime={quote.date}>{day(quote.date)}
        {quote.valid && <span>Until {day(quote.valid)}</span>}
      </time>
      <b className="quote-value">{totals.total}</b>
      <div className="quote-row-action">
        <RowMenu name={'quotation ' + quote.number} menuLabel="Quotation actions"
          actions={options} disabled={busy}
          onChoose={mode => onAction({ mode, quote, totals, revision: record.revision, link: record.link })} />
      </div>
    </article>
  )
}

export default function QuotationHistory({ onNew, onOpen, notice, onNotice }) {
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(1)
  const [oldest, setOldest] = useState(false)
  const [dialog, setDialog] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const layout = useView('quotations')
  const { data, error, retry } = useRead('/quotations/history', {
    params: { term: term.trim(), page, oldest, includeCounts: false }, delay: term ? 150 : 0,
  })

  function close() {
    if (dialog?.mode === 'email' || dialog?.mode === 'view') retry()
    setDialog(null)
    setActionError('')
  }

  async function choose(selection) {
    const { mode, quote, revision, totals } = selection
    setActionError('')
    onNotice('')
    if (mode === 'edit' || mode === 'revise') return onOpen(quote, revision, selection.link, mode === 'revise')
    if (mode === 'response') {
      const { response } = selection
      if (response === 'Accepted' && !window.confirm('Accept ' + quote.number + ' for ' + quoteTotals(quote).total +
        '? This replaces the unsigned Service Report charges on this ticket.')) return
      setBusy(true)
      try {
        await request('/quotations/response', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: quote.id, revision, response }),
        })
        onNotice(quote.number + ' · ' + response + (response === 'Accepted' ? ' · Service Report updated.' : ''))
        retry()
      } catch (reason) {
        setActionError(reason.message)
      } finally {
        setBusy(false)
      }
      return
    }
    if (mode === 'view' || mode === 'delete' || mode === 'email') return setDialog(selection)
    setBusy(true)
    try {
      await quotationOutput(mode, quote, totals)
    } catch (reason) {
      setActionError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setActionError('')
    try {
      await request('/quotations/' + encodeURIComponent(dialog.quote.id), {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: dialog.revision }),
      })
      close()
      onNotice('Quotation ' + dialog.quote.number + ' deleted.')
      if (page > 1 && data?.rows.length === 1) setPage(page - 1)
      else retry()
    } catch (reason) {
      setActionError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  const quote = dialog?.quote
  return (
    <div className="tickets ticket-page quote-history" data-active="true">
      <section className="search-panel">
        <div className="line ticket-search-bar">
          <h1>Quotation History</h1>
          <DirectorySearch label="Search quotations" value={term} placeholder="Search quotations"
            onChange={value => { setTerm(value); setPage(1) }} />
          <button type="button" className="primary" aria-haspopup="dialog" onClick={onNew}>
            <Plus size={18} aria-hidden="true" /> New Quotation
          </button>
        </div>
      </section>
      {!dialog && actionError && <p role="alert">{actionError}</p>}
      {notice && <p role="status">{notice}</p>}
      <section className="panel results" aria-label="Quotation history" data-view={layout.view}>
        <div className="history-title">
          <h2>All quotations {data && <span role="status">{data.total}</span>}</h2>
          <div className="record-tools">
            <SortBy
              sorts={{ '': 'Newest first', oldest: 'Oldest first' }}
              value={oldest ? 'oldest' : ''}
              onChange={next => { setOldest(next === 'oldest'); setPage(1) }}
            />
            <ViewToggle {...layout} listFirst />
          </div>
        </div>
        {error && <div className="line panel" role="alert">{error}<button onClick={retry}>Retry</button></div>}
        {!error && !data && <p className="empty-history" role="status">Loading quotations…</p>}
        {data && !data.total && <p className="empty-history">{term ? 'No matching quotations' : 'No saved quotations yet'}</p>}
        <div className="ticket-rows">
          {layout.view === 'list' && data?.total > 0 && (
            <div className="ticket-columns" aria-hidden="true">
              <span>Quotation no.</span><span>Customer</span><span>Subject</span>
              <span>Date</span><span>Total</span><span>Actions</span>
            </div>
          )}
          {data?.rows.map(record => (
            <Entry key={record.quote.id ?? record.quote.number} record={record} onAction={choose} busy={busy} />
          ))}
        </div>
        {data && <CustomerPages directory={{ page, total: data.total, goTo: setPage }}
          size={data.pageSize} label="Quotation history pages" item="quotation" />}
      </section>
      {dialog?.mode === 'email' && <QuotationEmail selection={dialog} onClose={close} />}
      {dialog?.mode === 'view' && (
        <QuotationView selection={dialog} busy={busy} error={actionError} onOutput={choose} onClose={close} />
      )}
      {dialog?.mode === 'delete' && (
        <CustomerDialog title="Delete quotation?" className="quotation-delete" icon={Trash2} saving={busy} onClose={close}>
          <section>
            <p>Remove quotation <strong>{quote.number}</strong> for <strong>{quote.name}</strong> from history?</p>
            {actionError && <p role="alert">{actionError}</p>}
            <div className="actions">
              <button type="button" data-initial-focus disabled={busy} onClick={close}>Cancel</button>
              <button type="button" className="confirm-delete" disabled={busy} onClick={remove}>
                <Trash2 size={16} /> Delete quotation
              </button>
            </div>
          </section>
        </CustomerDialog>
      )}
    </div>
  )
}
