import { useState } from 'react'
import DirectorySearch from './DirectorySearch.jsx'
import { TicketPlus } from 'lucide-react'
import Pagination from './Pagination.jsx'
import { useRecordPage } from './usePages.js'
import RecordTools, { useView } from './RecordTools.jsx'
import './CustomerMatches.css'

function MatchList({ directory, onSelect, selecting }) {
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
              aria-label={selecting ? "Select " + name : `New Ticket for ${name}`}
              aria-haspopup={selecting ? undefined : 'dialog'}
              onClick={() => onSelect(customer)}
            >
              {selecting ? 'Select' : <><TicketPlus size={17} aria-hidden="true" /> New Ticket</>}
            </button>
          </article>
        )
      })}
    </>
  )
}

export function TicketCustomerSearch({ onSelect }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()

  return (
    <div
      className="full ticket-customer-search"
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search') event.preventDefault()
      }}
    >
      <DirectorySearch label="Search customers" value={query} onChange={setQuery} />
      {term && (
        <CustomerMatches
          selecting
          search={{ term }}
          onSelect={customer => {
            onSelect(customer)
            setQuery('')
          }}
        />
      )}
    </div>
  )
}

export default function CustomerMatches({ search, onSelect, options = {}, onChange, selecting = false }) {
  const directory = useRecordPage('/customers/search', {
    params: { ...search, ...options, forTicket: true },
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
        {!selecting && (total > 1 || (loading && options.sort !== undefined)) && (
          <RecordTools
            module="customers"
            options={options}
            onChange={onChange}
            layout={layout}
          />
        )}
      </div>
      <Pagination label="Matching customer pages" pagination={directory.pagination} />
      <div className={!selecting && layout.view === 'grid' && total > 1 ? 'customer-cards' : undefined}>
        <MatchList key={options.sort} directory={directory} onSelect={onSelect} selecting={selecting} />
      </div>
    </section>
  )
}
