import { useEffect, useRef, useState } from 'react'
import { usePages } from './usePages.js'
import './CustomerPicker.css'

export default function CustomerPicker({ directory, onSelect }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const lookup = usePages('/customers/search', {
    enabled: Boolean(term),
    params: { term },
  })
  const { loading, error, retry } = directory
  const search = useRef(null)
  const pendingKey = useRef(null)

  // Enter may arrive while a typeahead read is in flight. Only act on
  // that exact query, and only if focus is still in the search box.
  useEffect(() => {
    if (lookup.loading || !pendingKey.current) return
    const key = pendingKey.current
    pendingKey.current = null
    if (document.activeElement !== search.current || !search.current) return
    const options = search.current.closest('.customer-picker').querySelectorAll('button')
    if (key === 'Enter' && lookup.total === 1) options[0]?.click()
    else options[0]?.focus()
  }, [lookup.loading, lookup.total])

  if (loading)
    return (
      <p className="full" role="status">
        Loading saved customers...
      </p>
    )
  if (error) {
    return (
      <div className="line full">
        <p role="status">Saved customers unavailable. Enter details below.</p>
        <button type="button" className="secondary" onClick={retry}>
          Retry
        </button>
      </div>
    )
  }
  if (!directory.total && !directory.hasCustomers) return null
  const results = lookup.records.slice(0, 5)

  function choose(customer) {
    onSelect(customer, search.current.form.elements)
    setQuery('')
    search.current.focus()
  }

  function handleKey(event) {
    if (event.nativeEvent.isComposing) return
    if (
      term &&
      lookup.loading &&
      event.target === search.current &&
      (event.key === 'Enter' || event.key === 'ArrowDown')
    ) {
      event.preventDefault()
      pendingKey.current = event.key
      return
    }
    if (event.key === 'Enter' && event.target === search.current) {
      event.preventDefault()
      if (results.length === 1) choose(results[0])
      else event.currentTarget.querySelector('button')?.focus()
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      pendingKey.current = null
      setQuery('')
      search.current.focus()
    } else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const options = Array.from(event.currentTarget.querySelectorAll('input, button'))
      const index = options.indexOf(event.target)
      options[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }

  return (
    <div className="customer-picker full" onKeyDown={handleKey}>
      <label>
        Find a saved customer
        <input
          ref={search}
          type="search"
          placeholder="Mobile number, name or email"
          autoComplete="off"
          value={query}
          onBlur={() => {
            pendingKey.current = null
          }}
          onChange={(event) => {
            pendingKey.current = null
            setQuery(event.target.value)
          }}
        />
      </label>
      <p role="status">
        {term &&
          !lookup.loading &&
          !lookup.error &&
          !lookup.total &&
          'No matches. Enter customer details below.'}
        {lookup.total > results.length &&
          `Showing ${results.length} of ${lookup.total}. Refine your search.`}
      </p>
      {term && lookup.error && (
        <button type="button" onClick={lookup.retry}>
          Retry
        </button>
      )}
      {results.map((customer) => (
        <button key={customer.customer} type="button" onClick={() => choose(customer)}>
          <strong>{customer.name || customer.contact || 'Unnamed customer'}</strong>
          <small>
            {[customer.mobile || customer.whatsapp, customer.email]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </button>
      ))}
    </div>
  )
}
