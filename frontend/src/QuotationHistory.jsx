import { useLayoutEffect, useRef, useState } from 'react'
import { Download, Eye, FileText, Mail, Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import { requiresQuotationRevision } from '../../shared/recordOptions.mjs'
import { formatTotals } from './reportAmounts.js'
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

const day = value => !value ? '' : new Date(value + 'T00:00:00').toLocaleDateString('en-GB', {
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

export function QuotationView(props) {
  return props.selection.link?.ticketKey ? <TicketQuotations {...props} /> : <SingleQuotation {...props} />
}

function TicketQuotations({ selection, busy: working, error, onOutput, onClose, onAction, onResponded }) {
  const [changing, setChanging] = useState(false)
  const [candidate, setCandidate] = useState(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const busy = working || saving
  const dialog = useRef(null)
  const [email, setEmail] = useState(null)
  const { data, error: loadError, retry } = useRead('/quotations/history', {
    params: { ticketKey: selection.link.ticketKey },
  })
  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [])
  const rows = (data?.rows ?? []).slice().sort((a, b) => Number(b.accepted) - Number(a.accepted))
  const accepted = rows.find(row => row.accepted)?.quote
  const initial = rows.find(row => row.accepted) ?? rows.find(row => row.quote.id === selection.quote.id) ?? rows[0]
  const name = initial?.quote.name || selection.quote.name
  async function respond({ quote, revision }, response) {
    if (busy) return
    setSaving(true)
    setFailure('')
    try {
      await request('/quotations/response', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: quote.id, revision, response, number: quote.number,
          expectedAccepted: accepted ? { id: accepted.id, number: accepted.number } : null }),
      })
      onResponded(quote.number + ' · ' + response + (response === 'Accepted' && data.reportType ? ' · Service Report updated.' : ''))
    } catch (reason) {
      setFailure(reason.message)
      dialog.current.querySelector('.history-list').scrollTop = 0
    } finally {
      setSaving(false)
    }
  }

  function select(record) {
    setFailure('')
    if (accepted) setCandidate(record)
    else if (window.confirm('Accept ' + record.quote.number + ' for ' + quoteTotals(record.quote).total +
      (data.sale ? '? New delivery challans will use these products.' : '? This replaces the unsigned Service Report charges on this ticket.'))) respond(record, 'Accepted')
  }

  function toggleChange() {
    setChanging(!changing)
    setFailure('')
    dialog.current.querySelector('.history-list').scrollTop = 0
  }

  return (
    <dialog ref={dialog} className="ticket-history quotation-view" aria-labelledby="quotation-view-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="history-header">
        <h2 id="quotation-view-title"><History aria-hidden="true" /> View Quotation</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={onClose}><X size={30} /></button>
      </div>
      <div className="history-list ticket-quotes" data-changing={changing}>
        {loadError ? <p role="alert">{loadError} <button type="button" onClick={retry}>Retry</button></p> :
          !data ? <p role="status">Loading quotations…</p> : <>
            <div className="history-toolbar">
              <div className="history-person">
                <span className="customer-initials" aria-hidden="true">{initialsFor(name)}</span>
                <div><h2>{name}</h2><small>Ticket {data.ticketId}{data.reportType && ' · ' + data.reportType}</small></div>
              </div>
              <span className="history-count">{rows.length} {rows.length === 1 ? 'quotation' : 'quotations'}</span>
            </div>
            {data.signed && data.reportType && <p>This Service Report is signed. Its charges are locked.</p>}
            {changing && <div className="switch-note">
              <div><b>Change accepted quotation</b>
                <small>{data.sale ? 'Select a sent quotation for the next delivery challan.' :
                  'Select a sent quotation. The Service Report will update only after you confirm the change.'}</small></div>
              <button type="button" className="secondary" disabled={busy} onClick={toggleChange}>Cancel</button>
            </div>}
            {error && <p role="alert">{error}</p>}
            {failure && !candidate && <p role="alert">{failure}</p>}
            <div className="quote-head" aria-hidden="true"><span>Quotation</span><span>Date</span><span>Status</span><span>Total</span></div>
            {rows.map(record => (
              <TicketQuote key={record.quote.id + ':' + record.quote.number + ':' + changing} record={record}
                ticket={data} initial={!changing && record === initial} busy={busy} onOutput={onOutput}
                onEmail={setEmail} onAction={onAction} changing={changing} onSelect={select}
                onChange={toggleChange} onRespond={respond} />
            ))}
          </>}
      </div>
      {candidate && <CustomerDialog title="Change Accepted Quotation?" icon={FileText} className="quote-confirm"
        saving={busy} onClose={() => setCandidate(null)}>
        <section>
          <div className="quote-comparison">
            <span>Current quotation</span><b>{accepted.number}</b><b>{quoteTotals(accepted).total}</b>
            <span>New quotation</span><b>{candidate.quote.number}</b><b>{quoteTotals(candidate.quote).total}</b>
          </div>
          <p>{data.sale ? 'New delivery challans will use this quotation. Saved challans will stay unchanged.' :
            'This replaces the Service Report charges, including any products added or edited in the report.'}</p>
          {failure && <p role="alert">{failure}</p>}
          <div className="actions">
            <button type="button" className="secondary" data-initial-focus disabled={busy}
              onClick={() => setCandidate(null)}>Cancel</button>
            <button type="button" className="primary" disabled={busy}
              onClick={() => respond(candidate, 'Accepted')}>Confirm Change</button>
          </div>
        </section>
      </CustomerDialog>}
      {email && <QuotationEmail selection={email} onClose={() => { setEmail(null); retry() }} />}
    </dialog>
  )
}

function TicketQuote({ record, ticket, initial, busy, onOutput, onEmail, onAction,
  changing, onSelect, onChange, onRespond }) {
  const { accepted, archived, revision, link } = record
  const quote = record.legacy ? earlierDraft(record.quote) : record.quote
  const totals = quoteTotals(quote)
  const sent = Boolean(quote.emailedAt)
  const supportsResponse = ticket.reportType || ticket.sale
  const revise = requiresQuotationRevision(quote, ticket)
  const status = accepted ? 'Accepted' : quote.response === 'Accepted' ? 'Superseded' :
    quote.response || (sent ? supportsResponse ? 'Pending' : 'Sent' : 'Draft')
  const charges = ticket.reportType && quoteTotals(quote, true)
  const amounts = charges && !charges.error && formatTotals(charges.basePaise, charges.taxPaise, ticket.advance)
  const selection = { quote, totals, revision, link, archived }
  const eligible = supportsResponse && sent && quote.signature && !accepted
  const locked = busy || (!ticket.sale && ticket.signed) || ticket.archived
  const canAccept = ticket.sale ? !totals.error : Boolean(amounts)
  const [open, setOpen] = useState(initial)
  const [more, setMore] = useState(false)
  return (
    <details name="ticket-quotation" open={open} onToggle={event => setOpen(event.currentTarget.open)} data-accepted={accepted}>
      <summary>
        <span className="quote-id"><FileText /><span><b>{quote.number}</b>
          <small>{quote.issue ? 'Revision ' + quote.issue : 'Original'}</small></span></span>
        <time dateTime={quote.date}>{day(quote.date)}</time>
        <span className="quote-status">{accepted && '✓ '}{status}</span>
        <b>{totals.total}</b>
        {changing && (eligible ?
          <button type="button" className={'quote-select ' + (open ? 'primary' : 'secondary')}
            disabled={locked || !canAccept} onClick={event => { event.preventDefault(); onSelect(record) }}>
            Select This Quotation
          </button> : <span className="quote-select">{accepted ? ticket.sale ? 'Accepted' : 'Used in Service Report' : 'Unavailable'}</span>)}
        <ChevronDown className="history-chevron" size={18} />
      </summary>
      {open && <div className="quote-body">
        <div className="line history-request">
          <strong>{quote.subject || 'Quotation details'}</strong>
          <div className="ticket-output">
            {outputActions.map(({ key, label, icon: Icon }) => (
              <button key={key} type="button" className="secondary" disabled={busy}
                onClick={() => onOutput({ ...selection, mode: key })}><Icon size={16} /> {label}</button>
            ))}
          </div>
        </div>
        {totals.error ? <p role="alert">{totals.error}</p> : <>
          <table>
            <thead><tr><th>Product / Service</th><th>HSN Code</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead>
            <tbody>{totals.rows.map((item, i) => <tr key={item.id ?? i}>
              <td>{[item.brand, item.name].filter(Boolean).join(' ')}
                {item.description && <small>{item.description}</small>}
                <small>{item.igst ? 'IGST 18%' : 'SGST ' + item.sgst + '% · CGST ' + item.cgst + '%'} · {inr(item.gross)} incl. tax</small>
              </td>
              <td>{item.hsn ?? ''}</td><td>{item.quantity}</td><td>{inr(item.unit)}{item.inclusive && <small>{'₹' + item.price} incl. tax</small>}</td>
              <td>{inr(item.amount)}</td>
            </tr>)}</tbody>
          </table>
          <div className="quote-breakdown">{totals.summary.map(([label, value]) =>
            <span key={label}>{label} <b>{value}</b></span>)}</div>
        </>}
        {((ticket.sale && accepted && !changing) || (amounts && (accepted || sent))) && <div className="quote-balance">
          <b>{ticket.sale ? '✓ Accepted' : accepted ? '✓ Accepted · Used in Service Report' : changing ? 'If selected' : 'If accepted'}</b>
          {amounts && <span>{amounts.advance && 'Advance ' + amounts.advance + ' · '}Balance <strong>{amounts.balance || amounts.total}</strong></span>}
          {accepted && !changing && <button type="button" className="secondary" disabled={locked ||
            !ticket.rows.some(row => !row.accepted && row.quote.emailedAt && row.quote.signature)}
            onClick={onChange}>Change Quotation</button>}
        </div>}
        {!changing && <div className="quote-controls">
          <button type="button" className="secondary" aria-expanded={more} onClick={() => setMore(!more)}>
            Details <ChevronDown size={14} /></button>
          {!archived && <button type="button" className="secondary" disabled={busy} onClick={() => onEmail(selection)}>Send Email</button>}
          {onAction && !archived && <>
            <button type="button" className="secondary" disabled={busy}
              onClick={() => onAction({ ...selection, mode: revise ? 'revise' : 'edit' })}>
              {revise ? 'Revise Quotation' : 'Edit'}</button>
            {!quote.issue && !accepted && <button type="button" className="secondary" disabled={busy}
              onClick={() => onAction({ ...selection, mode: 'delete' })}>Delete</button>}
          </>}
          {eligible && ['Pending', 'Not Accepted'].includes(status) &&
            <button type="button" className="secondary" disabled={busy || ticket.archived}
              onClick={() => onRespond(record, status === 'Pending' ? 'Not Accepted' : 'Pending')}>
              {status === 'Pending' ? 'Not Accepted' : 'Pending'}</button>}
          {eligible && <button type="button" className="primary" disabled={locked || !canAccept}
            onClick={() => onSelect(record)}>Accept Quotation</button>}
        </div>}
        {more && <div className="history-info">
          {quote.valid && <p>Valid until {day(quote.valid)}</p>}
          {quote.ticketId && <p>Ticket Number · {quote.ticketId} · {day(quote.ticketDate)}</p>}
          {quote.reference && quote.reference !== quote.ticketId && <p>Reference · {quote.reference}</p>}
          <TicketFields ticket={quote} fields={addressFields} title={<><MapPin />Address details</>} />
          <TicketFields ticket={quote} fields={[['signer', 'Authorized signature']]} />
        </div>}
      </div>}
    </details>
  )
}

function SingleQuotation({ selection, busy, error, onOutput, onClose }) {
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
                  ['name', 'Product name'], ...(item.hsn ? [['hsn', 'HSN Code']] : []), ['quantity', 'Quantity'], ['price', item.inclusive ? 'Unit price incl. tax' : 'Unit price'],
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

function Entry({ record, onAction, busy }) {
  const current = record.legacy ? earlierDraft(record.quote) : record.quote
  const quote = record.acceptedQuote ?? current
  const totals = quoteTotals(quote)
  const issued = requiresQuotationRevision(current, record)
  const options = actions.filter(action => action.key !== 'delete' || !(current.issue || current.response === 'Accepted'))
    .map(action => issued && action.key === 'edit' ? { ...action, key: 'revise', label: 'Revise Quotation' } : action)

  function choose(mode) {
    // Archived snapshots can be printed, but edits and email still target the current record.
    const target = outputActions.some(action => action.key === mode) ? quote : current
    onAction({ mode, quote: target, totals: target === quote ? totals : quoteTotals(target),
      revision: record.revision, link: record.link })
  }

  const initials = initialsFor(quote.name)

  return (
    <article>
      <div className="row-meta">
        <strong>{quote.number}</strong>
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
          onChoose={choose} />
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
    params: { term: term.trim(), page, oldest, groupTickets: true, includeCounts: false }, delay: term ? 150 : 0,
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
    if (mode === 'edit' || mode === 'revise') {
      setDialog(null)
      return onOpen(quote, revision, selection.link, mode === 'revise')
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
        <QuotationView selection={dialog} busy={busy} error={actionError} onOutput={choose} onAction={choose} onClose={close}
          onResponded={message => { onNotice(message); close() }} />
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
