import { useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Download,
  FileText,
  Printer,
  Ticket,
  X,
} from 'lucide-react'
import { allowsTicketApproval } from '../../shared/recordOptions.mjs'
import { contactFields, serviceFields, TicketFields, ticketProductFields } from './TicketFields.jsx'
import { customerKey, requestTypeLabel, ticketStatusLabel, visibleServiceType, visibleTicketIssue } from './tickets.js'
import { useRecordPage } from './usePages.js'
import Pagination from './Pagination.jsx'
import TicketDetail from './TicketDetail.jsx'
import RecordTools from './RecordTools.jsx'
import SignaturePreview from './signing/SignaturePreview.jsx'
import { SavedTicketAgreement } from './signing/TicketAgreement.jsx'
import { displayTerms } from './serviceTerms.js'
import { TicketSummary } from './signing/TicketSummary.jsx'
import './TicketHistory.css'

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
          onClick={() => onUpdate(ticket.id, { status: 'Pending' }, ticket.editVersion)}
        >
          <Clock3 size={16} /> Pending
        </button>
        <button
          className="primary"
          type="button"
          aria-pressed={ticket.status === 'Completed'}
          onClick={() => onUpdate(ticket.id, { status: 'Completed' }, ticket.editVersion)}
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

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit',
})

function HistoryEntry({ ticket, expanded, onUpdate, onApproved, onReport }) {
  const [opened, setOpened] = useState(expanded)
  const [revision, setRevision] = useState(0)
  const date = dateFormat.format(ticket.date)
  const status = ticketStatusLabel(ticket.status)

  return (
    <details
      open={expanded}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}
    >
      <summary>
        <div className="job-heading">
          <strong><Ticket size={18} /> {ticket.id}</strong>
          <time dateTime={ticket.date.toISOString()}>
            <CalendarDays size={14} /> {date}
          </time>
        </div>
        <div className="job-badges">
          {ticket.status !== 'Completed' && <PriorityBadge ticket={ticket} />}
          {status && (
            <span className="history-status" data-status={status} aria-live="polite">
              {status}
            </span>
          )}
        </div>
        <ChevronDown className="history-chevron" size={18} />
      </summary>
      {(expanded || opened) && (
        <TicketDetail key={revision} ticket={ticket} history>
          {(detail, signature) => (
            <HistoryInfo
              ticket={detail}
              signature={signature}
              onApproved={() => {
                setRevision(value => value + 1)
                onApproved()
              }}
              onReport={onReport}
              onUpdate={onUpdate}
            />
          )}
        </TicketDetail>
      )}
    </details>
  )
}

function OriginalAgreement({ summary, ticket }) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Original ticket acknowledgement <ChevronDown size={16} /></summary>
      {open && (
        <div className="saved-feedback">
          <TicketSummary
            summary={{
              ...summary,
              terms: displayTerms(summary.terms),
              serviceCategory: visibleServiceType(summary),
              issue: visibleTicketIssue(summary, ticket),
            }}
            historical
          />
        </div>
      )}
    </details>
  )
}

function TicketDocuments({ ticket, signature, onReport }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function output(print) {
    if (busy) return
    const viewer = print ? window.open('', '_blank') : null
    if (print && !viewer) {
      setError('Allow pop-ups to print, or export the PDF and print it from your device.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { createTicketPdf } = await import('./reportPdf.js')
      const pdf = await createTicketPdf(ticket, signature)
      if (viewer) {
        // Limit the lifetime of print URLs that can contain a customer signature.
        const stream = await pdf.getStream()
        stream.setOpenActionAsPrint()
        const url = URL.createObjectURL(await pdf.getBlob())
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        viewer.location.replace(url)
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
    <div className="line">
      <button
        type="button"
        className="secondary report-button"
        aria-haspopup="dialog"
        onClick={() => onReport(ticket)}
      >
        <FileText size={16} aria-hidden="true" />
        Service Report
      </button>
      <button type="button" className="secondary" disabled={busy} onClick={() => output(false)}>
        <Download size={16} /> Export PDF
      </button>
      <button type="button" className="secondary" disabled={busy} onClick={() => output(true)}>
        <Printer size={16} /> Print
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

const historyFields = [...serviceFields, ['approval', 'Customer acknowledgement']]

function HistoryInfo({ ticket, signature, onApproved, onReport, onUpdate }) {
  const canApprove = allowsTicketApproval(ticket.requestType)
  const issue = visibleTicketIssue(ticket)
  const later = Boolean(ticket.originalSummary?.ticketId)
  return (
    <div className="history-info" data-approved={Boolean(signature)}>
      <div className="line">
        <h3>{requestTypeLabel(ticket.requestType)}</h3>
        <TicketDocuments ticket={ticket} signature={signature} onReport={onReport} />
      </div>
      {issue && <p>{issue}</p>}
      <TicketFields
        ticket={{
          ...ticket,
          serviceCategory: visibleServiceType(ticket),
          approval: signature ? 'Approved' : 'Not approved',
        }}
        fields={canApprove || signature ? historyFields : serviceFields}
      />
      {(ticket.products ?? [ticket]).map((line, index) => (
        <TicketFields
          key={line.id}
          title={ticket.products ? 'Product ' + (index + 1) : undefined}
          ticket={{
            ...line,
            serialNumbers: ticket.requestType === 'Warranty' ? line.serials?.join(', ') : undefined,
          }}
          fields={ticketProductFields(ticket.requestType)}
        />
      ))}
      <TicketFields ticket={ticket} fields={contactFields} />
      {canApprove && !signature && !ticket.approvalUnavailable && (
        <SavedTicketAgreement key={ticket.editVersion} ticket={ticket} onApproved={onApproved} />
      )}
      {signature && (
        <SignaturePreview strokes={signature} label={later ? 'Ticket approval signature' : 'Ticket creation signature'}>
          <strong>Customer e-signature</strong>
          <p>{later ? 'After ticket creation' : 'At ticket creation'} · View only</p>
        </SignaturePreview>
      )}
      {signature && ticket.originalSummary && (
        <OriginalAgreement summary={ticket.originalSummary} ticket={ticket} />
      )}
      <TicketStatus ticket={ticket} onUpdate={onUpdate} />
    </div>
  )
}

export default function TicketHistory({
  customer,
  onClose,
  onStatusChange,
  onApproved,
  onReport,
}) {
  const dialog = useRef(null)
  const [options, setOptions] = useState({})
  const key = customerKey(customer)
  const [updates, setUpdates] = useState(new Map())
  const { data, error, retry, pagination, total } = useRecordPage('/tickets/history', {
    params: { key, ...options },
    revision: options.statuses?.length || options.sort === 'status' ? updates : 0,
  })
  const history = (data?.rows ?? [])
    .map(row => ({ ...row, ...updates.get(row.id), date: new Date(row.date) }))

  async function update(id, changes, version) {
    const saved = await onStatusChange(id, changes, version)
    if (!saved) return false
    setUpdates(previous => new Map(previous).set(id, { ...previous.get(id), ...saved }))
    return true
  }

  const displayName = customer.name.trim() || 'Unnamed customer'
  const initials = displayName.split(/\s+/).slice(0, 2)
    .map(word => word[0]).join('').toUpperCase()

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog
      className="ticket-history"
      ref={dialog}
      aria-labelledby="history-title history-customer"
      onClose={onClose}
    >
      <div className="history-header">
        <span className="customer-initials" aria-hidden="true">{initials}</span>
        <div>
          <h2 id="history-customer">{displayName}</h2>
        </div>
        <button aria-label="Close history" onClick={() => dialog.current.close()}>
          <X size={20} />
        </button>
      </div>
      <div className="history-list">
        <div className="history-toolbar">
          <h2 id="history-title">Ticket history <span>{total}</span></h2>
          <RecordTools module="activity" options={options} onChange={setOptions} />
        </div>
        <Pagination label="View Tickets pages" pagination={pagination} />
        {error && <div role="alert">{error}<button onClick={retry}>Retry</button></div>}
        {!error && !data && <p role="status">Loading...</p>}
        {data && !history.length && <p>No matching tickets</p>}
        {history.map((ticket, index) => (
          <HistoryEntry
            key={ticket.id}
            ticket={ticket}
            expanded={index === 0}
            onUpdate={update}
            onApproved={onApproved}
            onReport={onReport}
          />
        ))}
      </div>
    </dialog>
  )
}
