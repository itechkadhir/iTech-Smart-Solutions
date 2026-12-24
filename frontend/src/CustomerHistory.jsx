import { useState } from 'react'
import RecordTools from './RecordTools.jsx'
import { Eye } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { customerGst } from './customers.js'
import { customerFields } from './customerWorkbook.js'
import { ticketStatusLabel } from './tickets.js'
import { useRecordPage } from './usePages.js'
import Pagination from './Pagination.jsx'

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function Activity({ serial, options }) {
  const filtered = options.sort || options.statuses?.length || options.priorities?.length
  const { records, loading, error, retry, pagination } = useRecordPage(
    `/customers/${serial}/history`,
    { params: options },
  )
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
  return (
    <>
      <Pagination label="Customer ticket history pages" pagination={pagination} />
      {loading ? (
        <p role="status">Loading history…</p>
      ) : records.length ? (
        <ActivityRows records={records} />
      ) : (
        <p>{filtered ? 'No matching tickets' : 'No tickets yet.'}</p>
      )}
    </>
  )
}

function ActivitySummary({ status, description }) {
  const text = [ticketStatusLabel(status), description].filter(Boolean).join(' · ')
  return text && <p>{text}</p>
}

function ActivityRows({ records }) {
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
          <ActivitySummary status={status} description={description} />
        </li>
      ))}
    </ol>
  )
}

export default function CustomerHistory({ customer, onClose }) {
  const [options, setOptions] = useState({})
  return (
    <CustomerDialog
      title="Customer details"
      icon={Eye}
      className="customer-view"
      onClose={onClose}
    >
      <div className="customer-record">
        <dl>
          {customerFields.map(({ key, label }) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{(key === 'gst' ? customerGst(customer) : customer[key]) || '—'}</dd>
            </div>
          ))}
        </dl>
        <div className="line activity-toolbar">
          <h3>Ticket history</h3>
          <RecordTools module="activity" options={options} onChange={setOptions} />
        </div>
        <Activity serial={customer.serial} options={options} />
      </div>
    </CustomerDialog>
  )
}
