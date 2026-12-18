import { Fragment } from 'react'
import { Eye } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { customerFields } from './customerWorkbook.js'
import { useRecords } from './useRecords.js'

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function Activity({ serial }) {
  const { records, loading, error, retry } = useRecords(
    `/customers/${serial}/history`,
  )

  if (loading) return <p role="status">Loading history…</p>
  if (error)
    return (
      <div
        role="alert"
        className="line"
      >
        {error}
        <button onClick={retry}>Retry</button>
      </div>
    )
  if (!records.length) return <p>No tickets yet.</p>

  return (
    <ol className="customer-activity">
      {records.map(({ reference, description, occurred, status }) => (
        <li key={reference}>
          <div className="line">
            <strong>Ticket · {reference}</strong>
            <time dateTime={occurred}>
              {dateFormat.format(new Date(occurred))}
            </time>
          </div>
          <p>
            {status}
            {description && ' · ' + description}
          </p>
        </li>
      ))}
    </ol>
  )
}

export default function CustomerHistory({ customer, onClose }) {
  return (
    <CustomerDialog
      title="Customer details"
      icon={Eye}
      className="customer-view"
      onClose={onClose}
    >
      <div className="customer-record">
        <dl>
          <dt>S.No.</dt>
          <dd>{customer.serial}</dd>
          {customerFields.map(({ key, label }) => (
            <Fragment key={key}>
              <dt>{label}</dt>
              <dd>{customer[key] || '—'}</dd>
            </Fragment>
          ))}
        </dl>
        <h3>Ticket history</h3>
        <Activity serial={customer.serial} />
      </div>
    </CustomerDialog>
  )
}
