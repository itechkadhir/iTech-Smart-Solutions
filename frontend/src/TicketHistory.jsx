import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Download,
  Eye,
  FileText,
  History,
  MapPin,
  Printer,
  Box,
  Ticket,
  ClipboardCheck,
  Folder,
  ShieldCheck,
  ShoppingBag,
  Wrench,
  X,
} from 'lucide-react'
import { contactFields, ticketProductFields, amountFields, TicketFields } from './TicketFields.jsx'
import { requestLabel, serviceLabel, requestDetailFields } from '../../shared/recordOptions.mjs'
import { customerKey } from './tickets.js'
import { request, useRead } from './useRecords.js'
import { ticketHistorySize as pageSize } from '../../shared/recordOptions.mjs'
import CustomerPages from './CustomerPages.jsx'
import TicketDetail from './TicketDetail.jsx'
import RecordTools from './RecordTools.jsx'
import SignaturePreview from './signing/SignaturePreview.jsx'
import './TicketHistory.css'
import TicketView from './TicketView.jsx'

const ticketIcons = new Map([
  ['On-Call Service', Wrench], ['Sales', ShoppingBag], ['Project', Folder],
  ['Warranty', ShieldCheck], ['AMC', ClipboardCheck],
])

function viewType(request) {
  const type = requestLabel(request)
  return type === 'Service' ? serviceLabel(request) : type
}

export function PriorityBadge({ ticket }) {
  const { priority } = ticket
  return (
    <span className="priority-badge" data-priority={priority}>
      {priority ? priority + ' priority' : 'Priority not set'}
    </span>
  )
}

function TicketStatus({ ticket, onUpdate }) {
  return (
    <>
      <div className="status-options" role="group" aria-label={`Status for ${ticket.id}`}>
        <strong>Update status</strong>
        <button
          type="button"
          aria-pressed={ticket.status === 'Pending'}
          onClick={() => onUpdate(ticket.id, { editVersion: ticket.editVersion, status: 'Pending' })}
        >
          <Clock3 size={16} /> Pending
        </button>
        <button
          className="primary"
          type="button"
          aria-pressed={ticket.status === 'Completed'}
          onClick={() => onUpdate(ticket.id, { editVersion: ticket.editVersion, status: 'Completed' })}
        >
          <CheckCircle2 size={16} /> Completed
        </button>
      </div>
      {ticket.feedback && (
        <div className="saved-feedback">
          <strong>Customer feedback</strong>
          <p>{ticket.feedback}</p>
        </div>
      )}
    </>
  )
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' })
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const addressFields = contactFields.map(([key, label]) => [key, key === 'email' ? 'Email ID' : label])

function HistoryEntry({ ticket, expanded, locate, onUpdate, onReport, onQuote, onAmcChanged }) {
  const [loaded, setLoaded] = useState(null)
  const entry = useRef(null)
  const info = ticket.editVersion ? ticket : loaded ?? ticket
  const kind = viewType(loaded?.requestType ?? ticket.requestType)
  const Icon = ticketIcons.get(kind)
  const title = kind === 'Warranty' || kind === 'AMC' ? kind + ' Service' : kind
  const [opened, setOpened] = useState(expanded)
  const date = dateFormat.format(ticket.date) + ', ' + timeFormat.format(ticket.date)

  useLayoutEffect(() => {
    if (!locate || !loaded || !entry.current.open) return
    // Move only the dialog's own scroll area after the selected details load.
    const list = entry.current.parentElement
    list.scrollTop += entry.current.getBoundingClientRect().top - list.getBoundingClientRect().top
  }, [locate, loaded])

  return (
    <details
      ref={entry}
      className={Icon ? 'ticket-view-entry' : undefined}
      open={expanded}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}
    >
      {Icon ? (
        <summary>
          <strong><Icon /> {title}</strong>
          <b>{ticket.id}</b>
          <span>{info.priority ? info.priority + ' priority' : 'Priority not set'}</span>
          <span className="history-status" data-status={info.status} aria-live="polite">{info.status}</span>
        </summary>
      ) : (
        <summary>
          <div className="job-heading">
            <strong data-long={ticket.id.length > 9}>
              <Ticket size={18} /> {/^[0-9]+$/.test(ticket.id) ? '#' : ''}{ticket.id}
            </strong>
            <time dateTime={ticket.date.toISOString()}>
              <CalendarDays size={14} /> {date}
            </time>
          </div>
          <div className="job-badges">
            {ticket.status !== 'Completed' && (
              <span className="ticket-priority" data-priority={ticket.priority}>{ticket.priority || '—'}</span>
            )}
            <span className="history-status" data-status={ticket.status} aria-live="polite">
              {ticket.status}
            </span>
          </div>
          <ChevronDown className="history-chevron" size={18} />
        </summary>
      )}
      {(expanded || opened) && (
        <TicketDetail ticket={ticket} history onResolved={setLoaded}>
          {(detail, review) => (
            <HistoryInfo
              ticket={detail}
              initialReview={review}
              onAmcChanged={onAmcChanged}
              onReport={onReport}
              onQuote={onQuote}
              onUpdate={onUpdate}
            />
          )}
        </TicketDetail>
      )}
    </details>
  )
}

// Share the same fresh approval between the open ticket and all PDF actions.
// Ignore an older poll that finishes after a resend or another check.
function useTicketReview({ id, editVersion }, initialReview) {
  const [review, setReview] = useState(initialReview)
  const sequence = useRef(0)
  const refresh = useCallback(async signal => {
    const check = ++sequence.current
    const current = await request('/tickets/' + encodeURIComponent(id) + '?view=history', {
      signal, cache: 'no-store',
    }).catch(error => {
      if (error.status !== 404) throw error
      return null
    })
    if (signal?.aborted) return null
    const matches = current && current.editVersion === editVersion
    if (check === sequence.current) setReview(matches ? current : { stale: true })
    return matches ? current : null
  }, [id, editVersion])

  function markSent() {
    sequence.current++
    setReview(previous => previous.stale ? previous : { ...previous, ticketApproval: { pending: true } })
  }
  return { review, refresh, markSent }
}

function TicketActions({ ticket, amounts, onReport, refresh }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function output(action) {
    if (busy) return
    const display = action !== 'export'
    const viewer = display ? window.open('', '_blank') : null
    if (display && !viewer) {
      setError(action === 'preview'
        ? 'Allow pop-ups to preview the ticket PDF.'
        : 'Allow pop-ups to print, or export the PDF and print it from your device.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { createTicketPdf } = await import('./reportPdf.js')
      // Email approvals and engineer signatures can arrive while the ticket is open.
      const current = await refresh()
      if (!current) {
        viewer?.close()
        setError('Ticket changed. Reopen it before preparing the PDF.')
        return
      }
      const pdf = createTicketPdf(current, amounts, current.creationSignature, current.creationSignedAt)
      if (action === 'preview') {
        const url = URL.createObjectURL(await pdf.getBlob())
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        viewer.location.replace(url)
      } else if (action === 'print') {
        await pdf.print(viewer)
      } else {
        await pdf.download('Ticket-' + ticket.id.replace(/[^\w.-]+/g, '-') + '.pdf')
      }
    } catch {
      viewer?.close()
      setError('Could not prepare the ticket PDF. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="ticket-output">
        <button type="button" className="secondary" disabled={busy} onClick={() => output('preview')}>
          <Eye size={17} aria-hidden="true" /> Preview PDF
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => output('export')}>
          <Download size={17} aria-hidden="true" /> Export PDF
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => output('print')}>
          <Printer size={17} aria-hidden="true" /> Print
        </button>
        {onReport && <button
          type="button"
          className="primary report-button"
          aria-haspopup="dialog"
          onClick={() => onReport(ticket)}
        >
          <FileText size={22} aria-hidden="true" />
          Service Report
        </button>}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  )
}

function HistoryInfo({ ticket, initialReview, onReport, onUpdate, onQuote, onAmcChanged }) {
  const approval = useTicketReview(ticket, initialReview)
  const type = requestLabel(ticket.requestType)
  const service = type === 'Service' && serviceLabel(ticket.requestType)
  const subtitle = [ticket.issue && type, service, ticket.department]
    .filter(Boolean).join(' · ')
  const amounts = Object.fromEntries(amountFields.map(([key]) => {
    const value = ticket[key]
    return [key, value == null || value === '' ? null : currency.format(value).replace(/\.00$/, '')]
  }))
  const products = ticket.products?.length ? ticket.products : [ticket]

  const kind = viewType(ticket.requestType)
  if (ticketIcons.has(kind)) {
    return (
      <TicketView kind={kind} ticket={ticket} products={products} approval={approval}
        onUpdate={onUpdate} onReport={onReport} onQuote={onQuote} onAmcChanged={onAmcChanged}>
        <TicketActions ticket={ticket} amounts={amounts} refresh={approval.refresh} />
      </TicketView>
    )
  }

  const { creationSignature, originalAcknowledgement } = approval.review
  const original = originalAcknowledgement?.strokes ?? creationSignature
  return (
    <div className="history-info" data-customer-type={ticket.type}>
      <div className="line history-request">
        <div>
          <h3 style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ticket.issue || type}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <TicketActions ticket={ticket} amounts={amounts} onReport={onReport} refresh={approval.refresh} />
      </div>
      <TicketFields ticket={ticket} fields={requestDetailFields} />
      {products.map((line, index) => (
        <TicketFields
          key={line.id ?? index}
          title={<><Box aria-hidden="true" />Product details{products.length > 1 && ' · ' + (index + 1)}</>}
          ticket={{ ...line, serialNumbers: service === 'On-Call Service' ? null : line.serials?.join(', ') }}
          fields={ticketProductFields(type)}
        />
      ))}
      <TicketFields ticket={amounts} fields={amountFields} />
      <TicketFields
        ticket={{ ...ticket, mobile: ticket.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2') }}
        fields={addressFields}
        title={<><MapPin aria-hidden="true" />Address details</>}
      />
      {original && (
        <SignaturePreview strokes={original} label="Ticket creation signature">
          <strong>Customer e-signature</strong>
          <p>{originalAcknowledgement ? 'Original ticket acknowledgement' : 'At ticket creation'} · View only</p>
        </SignaturePreview>
      )}
      <TicketStatus ticket={ticket} onUpdate={onUpdate} />
    </div>
  )
}

export default function TicketHistory({
  customer,
  onClose,
  onStatusChange,
  onQuote,
  onReport,
}) {
  const dialog = useRef(null)
  const [options, setOptions] = useState({})
  const key = customerKey(customer)
  // Resolve the initial page from the selected ticket. Manual navigation,
  // filtering and sorting then take over without a second history request.
  const [page, setPage] = useState(null)
  const selectedId = page === null ? customer.id : undefined
  const [updates, setUpdates] = useState({})
  const [revision, setRevision] = useState(0)
  const list = useRef(null)
  const { data, error, retry } = useRead('/tickets/history', {
    params: { key, ...options, batch: page ?? 1, selectedId },
    revision,
  })
  const total = data?.total ?? 0
  const current = Math.min(page ?? data?.batch ?? 1, Math.max(1, Math.ceil(total / pageSize)))
  if (data && page !== null && current !== page) setPage(current)
  const history = (data?.rows ?? [])
    .map(row => ({ ...row, ...(updates.source === data && updates.byId.get(row.id)), date: new Date(row.date) }))

  async function update(id, changes) {
    const saved = await onStatusChange(id, changes)
    if (!saved) return
    if (options.statuses?.length || options.sort === 'status') {
      setPage(1)
      setRevision(value => value + 1)
    } else {
      setUpdates(previous => ({
        source: data,
        byId: new Map(previous.source === data ? previous.byId : []).set(id, { ...changes, ...saved }),
      }))
    }
  }

  function goTo(number) {
    setPage(number)
    list.current.scrollTop = 0
  }

  const HeaderIcon = ticketIcons.has(viewType(customer.requestType)) ? Ticket : History
  const displayName = customer.name.trim() || 'Unnamed customer'
  const initials = displayName.split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog
      className="ticket-history view-tickets"
      ref={dialog}
      aria-labelledby="history-title history-customer"
      onClose={event => {
        // A receipt dialog can close or remount inside this ticket.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="history-header">
        <h2 id="history-title"><HeaderIcon aria-hidden="true" /> View Tickets</h2>
        <button aria-label="Close history" onClick={() => dialog.current.close()}>
          <X size={30} />
        </button>
      </div>
      <div className="history-list" ref={list}>
        <div className="history-toolbar">
          <div className="history-person">
            <span className="customer-initials" aria-hidden="true">{initials}</span>
            <h2 id="history-customer">{displayName}</h2>
            {data && <span className="history-count">{total} {total === 1 ? 'ticket' : 'tickets'}</span>}
          </div>
          <RecordTools
            module="activity"
            register
            defaultLabel="Newest first"
            options={options}
            onChange={next => {
              goTo(1)
              setOptions(next)
            }}
          />
        </div>
        {error && <div role="alert">{error}<button onClick={retry}>Retry</button></div>}
        {!error && !data && <p role="status">Loading...</p>}
        {data && selectedId && !history.some(ticket => ticket.id === selectedId)
          ? <p role="alert">The selected ticket is no longer in this history. Refresh the ticket list.</p>
          : data && !history.length && <p>No matching tickets</p>}
        {history.map((ticket, index) => (
          <HistoryEntry
            key={ticket.id}
            ticket={ticket}
            expanded={selectedId ? ticket.id === selectedId : index === 0}
            locate={index > 0 && ticket.id === selectedId}
            onUpdate={update}
            onAmcChanged={() => setRevision(value => value + 1)}
            onQuote={onQuote}
            onReport={onReport}
          />
        ))}
        <CustomerPages
          directory={{ page: current, total, goTo }}
          size={pageSize}
          item="ticket"
          label="View Tickets pages"
        />
      </div>
    </dialog>
  )
}
