import { useState } from 'react'
import { FileText, History, Mail, MapPin, Phone, UserRound } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import CustomerPages from './CustomerPages.jsx'
import RecordTools from './RecordTools.jsx'
import { customerFields } from './customerWorkbook.js'
import { useBatchedList } from './usePages.js'
import { customerActivitySize as pageSize } from '../../shared/recordOptions.mjs'
import './CustomerHistory.css'

const icons = { contact: UserRound, mobile: Phone, email: Mail, gst: FileText, address: MapPin }
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric',
})
const timeFormat = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit', minute: '2-digit', hour12: true,
})

function Profile({ customer }) {
  const name = customer.name || customer.contact || 'Unnamed customer'
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()
  return (
    <>
      <div className="history-identity">
        <span aria-hidden="true">{initials}</span>
        <h3>{name}</h3>
        <b data-type={customer.type}>{customer.type}</b>
      </div>
      <dl>
        {customerFields.map(({ key, label }) => {
          if (key === 'name' || (key === 'gst' && customer.type === 'Individual')) return null
          const Icon = icons[key]
          const value = key === 'mobile'
            ? customer.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')
            : customer[key]
          return (
            <div key={key}>
              <Icon aria-hidden="true" strokeWidth={1.7} />
              <dt>{label}</dt>
              <dd>{value || '—'}</dd>
            </div>
          )
        })}
      </dl>
    </>
  )
}

function ActivityRows({ records }) {
  return (
    <table className="customer-activity">
      <thead>
        <tr><th>Ticket Number</th><th>Issue</th><th>Date &amp; time</th><th>Status</th></tr>
      </thead>
      <tbody>
        {records.map(({ reference, description, occurred, status }) => {
          const date = new Date(occurred)
          return (
            <tr key={reference}>
              <th scope="row">{/^\d+$/.test(reference) ? '#' : ''}{reference}</th>
              <td>{description || '—'}</td>
              <td><time dateTime={occurred}>{dateFormat.format(date)}, {timeFormat.format(date)}</time></td>
              <td><span data-status={status}>{status}</span></td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Activity({ serial }) {
  const [options, setOptions] = useState({})
  const list = useBatchedList(`/customers/${serial}/history`, { params: options, size: pageSize })
  const { rows: records, loading, total, error, retry } = list
  const filtered = options.statuses?.length || options.priorities?.length
  return (
    <>
      <div className="line activity-toolbar">
        <h3>Ticket history <span>{loading || error ? '…' : total}</span></h3>
        <RecordTools
          module="activity"
          defaultLabel="Newest first"
          options={options}
          onChange={setOptions}
        />
      </div>
      {error ? (
        <div role="alert" className="line">
          {error}
          <button onClick={retry}>Retry</button>
        </div>
      ) : loading ? (
        <p role="status">Loading history…</p>
      ) : records.length ? (
        <>
          <ActivityRows records={records} />
          <CustomerPages directory={list} size={pageSize} item="ticket" label="Customer ticket history pages" />
        </>
      ) : (
        <p>{filtered ? 'No matching tickets' : 'No tickets yet.'}</p>
      )}
    </>
  )
}

export default function CustomerHistory({ customer, onClose }) {
  return (
    <CustomerDialog title="Customer history" icon={History} className="customer-view" onClose={onClose}>
      <div className="customer-record">
        <Profile customer={customer} />
        <Activity serial={customer.serial} />
      </div>
    </CustomerDialog>
  )
}
