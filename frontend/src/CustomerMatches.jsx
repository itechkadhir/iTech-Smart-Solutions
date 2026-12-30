import { useState } from 'react'
import DirectorySearch from './DirectorySearch.jsx'
import { Check } from 'lucide-react'
import Pagination from './Pagination.jsx'
import { useRecordPage } from './usePages.js'
import RecordTools, { useView } from './RecordTools.jsx'
import './CustomerMatches.css'

function MatchList({ directory, onSelect, onCallEntry }) {
  return (
    <>
      {directory.records.map((customer) => {
        const name = customer.name || customer.contact || 'Unnamed customer'
        const details = [customer.mobile, customer.name && customer.contact, customer.email]

        return (
          <article className="customer-match" key={customer.customer}>
            {onCallEntry && <span className="customer-initials" aria-hidden="true">
              {name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
            </span>}
            <div>
              <strong>{name}</strong>
              <p>{details.filter(Boolean).join(' · ')}</p>
            </div>
            <button
              type="button"
              className="secondary"
              aria-label={`Select customer ${name}`}
              onClick={() => onSelect(customer)}
            >
              <Check size={17} aria-hidden="true" />
              Select
            </button>
          </article>
        )
      })}
    </>
  )
}

function CustomerMatches({ term, onSelect, options, onChange, onCallEntry }) {
  const directory = useRecordPage('/customers/search', {
    params: { term, forTicket: true, ...options },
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
        <MatchList key={options.sort} directory={directory} onSelect={onSelect} onCallEntry={onCallEntry} />
      </div>
    </section>
  )
}

export default function CustomerLookup({ customer, onSelect, onCallEntry, compactSearch }) {
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState({})
  const term = query.trim().toLowerCase()

  function choose(record) {
    setQuery('')
    onSelect(record)
  }

  return (
    <div className="full ticket-customer-lookup">
      {onCallEntry && <strong className="lookup-caption">Search customer</strong>}
      <div className="line">
        <DirectorySearch label="Search customers" value={query} onChange={setQuery}
          placeholder="Search customers by name, phone, GST or email" compact={compactSearch} />
        {customer && (
          <button type="button" className="secondary" onClick={() => choose(null)}>
            Clear customer
          </button>
        )}
      </div>
      {term && (
        <CustomerMatches term={term} options={options} onChange={setOptions} onSelect={choose} onCallEntry={onCallEntry} />
      )}
    </div>
  )
}
