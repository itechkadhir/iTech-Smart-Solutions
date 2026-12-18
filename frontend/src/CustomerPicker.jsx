import { useRef, useState } from 'react'
import { findCustomers } from './customers.js'
import { useRecords } from './useRecords.js'
import './CustomerPicker.css'

export default function CustomerPicker({ onSelect }) {
  const { records, loading, error, retry } = useRecords('/customers')
  const [query, setQuery] = useState('')
  const search = useRef(null)

  if (loading)
    return (
      <p
        className="full"
        role="status"
      >
        Loading saved customers...
      </p>
    )
  if (error) {
    return (
      <div className="line full">
        <p role="status">
          Saved customers unavailable. Enter details below.
        </p>
        <button
          type="button"
          className="secondary"
          onClick={retry}
        >
          Retry
        </button>
      </div>
    )
  }
  if (!records.length) return null

  const term = query.trim()
  const matches = term ? findCustomers(records, term) : []
  const results = matches.slice(0, 5)

  function choose(customer) {
    onSelect(customer, search.current.form.elements)
    setQuery('')
    search.current.focus()
  }

  function handleKey(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && event.target === search.current) {
      event.preventDefault()
      if (results.length === 1) choose(results[0])
      else event.currentTarget.querySelector('button')?.focus()
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      setQuery('')
      search.current.focus()
    } else if (
      results.length &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      event.preventDefault()
      const options = Array.from(
        event.currentTarget.querySelectorAll('input, button'),
      )
      const index = options.indexOf(event.target)
      options[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }

  return (
    <div
      className="customer-picker full"
      onKeyDown={handleKey}
    >
      <label>
        Find a saved customer
        <input
          ref={search}
          type="search"
          placeholder="Mobile number, name, ID or email"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <p role="status">
        {term &&
          !matches.length &&
          'No matches. Enter customer details below.'}
        {matches.length > results.length &&
          `Showing ${results.length} of ${matches.length}. Refine your search.`}
      </p>
      {results.map((customer) => (
        <button
          key={customer.customer}
          type="button"
          onClick={() => choose(customer)}
        >
          <strong>{customer.name || customer.customer}</strong>
          <small>
            {[
              customer.customer,
              customer.mobile || customer.whatsapp,
              customer.email,
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </button>
      ))}
    </div>
  )
}
