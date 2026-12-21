import { TicketPlus } from 'lucide-react'
import Pagination from './Pagination.jsx'
import { useRecordPage } from './usePages.js'
import RecordTools, { useView } from './RecordTools.jsx'
import './CustomerMatches.css'

function MatchList({ directory, onSelect }) {
  return (
    <>
      {directory.records.map((customer) => {
        const name = customer.name || customer.contact || 'Unnamed customer'
        const details = [customer.mobile, customer.name && customer.contact, customer.email]

        return (
          <article className="customer-match" key={customer.customer}>
            <div>
              <strong>{name}</strong>
              <p>{details.filter(Boolean).join(' · ')}</p>
            </div>
            <button
              type="button"
              className="secondary"
              aria-label={`New Ticket for ${name}`}
              aria-haspopup="dialog"
              onClick={() => onSelect(customer)}
            >
              <TicketPlus size={17} aria-hidden="true" />
              New Ticket
            </button>
          </article>
        )
      })}
    </>
  )
}

export default function CustomerMatches({ search, onSelect, options, onChange }) {
  const directory = useRecordPage('/customers/search', {
    params: { ...search, ...options },
    delay: 110,
  })
  const layout = useView('ticket-customers')
  const { loading, error, retry, total } = directory

  if (error) {
    return (
      <div className="line customer-matches" role="alert">
        <p>Could not load saved customers.</p>
        <button type="button" onClick={retry}>
          Retry
        </button>
      </div>
    )
  }

  return (
    <section className="customer-matches" aria-label="Matching customers">
      <div className="line">
        <h3 role="status">
          {loading
            ? 'Searching customers…'
            : total
              ? `Matching customers (${total})`
              : 'No matching customers'}
        </h3>
        {(total > 1 || (loading && options.sort !== undefined)) && (
          <RecordTools
            module="customers"
            options={options}
            onChange={onChange}
            layout={layout}
          />
        )}
      </div>
      <Pagination label="Matching customer pages" pagination={directory.pagination} />
      <div className={layout.view === 'grid' && total > 1 ? 'customer-cards' : undefined}>
        <MatchList key={options.sort} directory={directory} onSelect={onSelect} />
      </div>
    </section>
  )
}
