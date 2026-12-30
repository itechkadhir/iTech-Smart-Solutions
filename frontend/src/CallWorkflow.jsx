import {
  CalendarDays,
  ChevronDown,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  FileText,
  Flag,
  Package,
  Ticket,
} from 'lucide-react'
import { serviceCallStatuses, serviceLabel } from '../../shared/recordOptions.mjs'
import './CallWorkflow.css'

export const [completed, atCenter, cancelled, escalated] = serviceCallStatuses
const choices = [
  [completed, CircleCheck, 'Service Report'],
  [atCenter, Package, 'Product Receipt'],
  [cancelled, CircleX, 'Record cancellation reason'],
  [escalated, Flag, 'Record reason and next steps'],
]

export function ReportSummary({ ticket, report, children }) {
  const name = ticket.name || ticket.contact || 'Customer'
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
  return (
    <details className="call-summary">
      <summary title="Report and address details" data-initial-focus>
        <span aria-hidden="true">{initials}</span>
        <strong>{name}</strong>
        <b>
          <Ticket />
          {ticket.id}
        </b>
        <b>{serviceLabel(report.serviceType)}</b>
        <b>
          <CalendarDays />
          {report.date
            ? new Date(report.date + 'T12:00').toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })
            : 'Report date'}
        </b>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="call-meta">{children}</div>
    </details>
  )
}

export function CallStatus({ value, onChange, disabled, project }) {
  return (
    <section className="call-panel" aria-label="Status of the service call">
      <h3>
        <ClipboardCheck />
        Status of the service call
      </h3>
      <div className="call-options">
        {choices.map(([status, Icon, hint]) => !(project && status === atCenter) && (
          <button
            type="button"
            key={status}
            aria-pressed={value === status}
            aria-label={status}
            disabled={disabled}
            onClick={() => onChange(value === status ? '' : status)}
          >
            <Icon aria-hidden="true" />
            <span>
              <strong>{status}</strong>
              {hint}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function CallNotes({ status, field }) {
  const cancel = status === cancelled
  return (
    <section className="call-panel">
      <h3>
        {cancel ? <CircleX /> : <Flag />}
        {cancel ? 'Cancellation' : 'Escalation or refusal'}
      </h3>
      <div className="report-grid">
        <label className={cancel ? 'report-wide' : ''}>
          {cancel ? 'Cancellation reason' : 'Reason for escalation or refusal'}
          <textarea
            rows="2"
            maxLength={4000}
            {...field(cancel ? 'cancellationReason' : 'escalationReason')}
          />
        </label>
        {!cancel && (
          <label>
            Next steps
            <textarea rows="2" maxLength={4000} {...field('nextSteps')} />
          </label>
        )}
      </div>
    </section>
  )
}

export function ReceiptStatus({ data, error, retry }) {
  const receipt = data?.receipt
  return (
    <section className="call-panel">
      <h3>
        <FileText />
        Product Receipt <span className="call-badge">{receipt?.number || 'Required'}</span>
      </h3>
      {error ? (
        <div role="alert">
          {error}{' '}
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      ) : !receipt ? (
        <span role="status">Checking receipt…</span>
      ) : (
        <div className="report-grid">
          {['customer', 'engineer'].map((role) => {
            const ink = receipt[role + 'Ink']
            return (
              <div className="call-signature" key={role}>
                <strong>{role === 'customer' ? 'Customer' : 'Engineer'} signature</strong>
                <span className="call-badge" data-pending={!ink}>
                  {ink ? 'Signed' : 'Pending'}
                </span>
                {ink && <span>{ink.name}</span>}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
