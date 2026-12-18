import { useState } from 'react'
import { TicketPlus } from 'lucide-react'
import { findCustomersByMobile } from './customers.js'
import { useRecords } from './useRecords.js'
import './CustomerMatches.css'

const pageSize = 5

function MatchList({ matches, onSelect }) {
  const [limit, setLimit] = useState(pageSize)

  return (
    <>
      {matches.slice(0, limit).map((customer) => {
        const name = customer.name || customer.contact || 'Unnamed customer'
        const details = [
          customer.mobile,
          customer.name && customer.contact,
          customer.email,
        ]

        return (
          <article
            className="customer-match"
            key={customer.customer}
          >
            <div>
              <strong>
                {customer.serial}. {name}
              </strong>
              <p>{details.filter(Boolean).join(' · ')}</p>
            </div>
            <button
              type="button"
              className="secondary"
              aria-label={`New Ticket for ${name}, customer ${customer.serial}`}
              aria-haspopup="dialog"
              onClick={() => onSelect(customer)}
            >
              <TicketPlus
                size={17}
                aria-hidden="true"
              />
              New Ticket
            </button>
          </article>
        )
      })}
      {matches.length > limit && (
        <button
          type="button"
          onClick={() => setLimit(limit + pageSize)}
        >
          Show more customers
        </button>
      )}
    </>
  )
}

export default function CustomerMatches({ digits, name, onSelect }) {
  const { records, loading, error, retry } = useRecords('/customers')
  const matches = findCustomersByMobile(records, digits, name)

  if (loading) {
    return (
      <p
        className="customer-matches"
        role="status"
      >
        Searching customers…
      </p>
    )
  }

  if (error) {
    return (
      <div
        className="line customer-matches"
        role="alert"
      >
        <p>Could not load saved customers.</p>
        <button
          type="button"
          onClick={retry}
        >
          Retry
        </button>
      </div>
    )
  }

  return (
    <section
      className="customer-matches"
      aria-label="Matching customers"
    >
      <h3 role="status">
        {matches.length
          ? `Matching customers (${matches.length})`
          : 'No matching customers'}
      </h3>
      <MatchList
        key={`${digits}:${name}`}
        matches={matches}
        onSelect={onSelect}
      />
    </section>
  )
}
