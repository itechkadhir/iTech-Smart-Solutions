import { useLayoutEffect, useRef, useState } from 'react'
import { resultRoom, revealResult, watchSearchStatus } from './searchVisibility.js'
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

  const results = useRef(null)

  useLayoutEffect(() => {
    const panel = results.current
    const fields = panel?.closest('.ticket-fields')
    const input = panel?.closest('.ticket-customer-lookup')?.querySelector('input[type="search"]')
    const first = panel?.querySelector('.customer-match')
    if (!fields || !input) return
    if (!first) {
      if (!loading && !total) return watchSearchStatus(fields, input, panel.querySelector('[role="status"]'))
      return
    }

    function fitCustomers() {
      const room = resultRoom(fields, input, panel)
      panel.style.setProperty('--customer-room', room + 'px')
      panel.removeAttribute('data-compact')
      panel.toggleAttribute('data-compact', first.offsetHeight > room - 2)

      // Include the sort and paging controls when the editor has enough space.
      const top = panel.getBoundingClientRect().top + panel.clientTop
      const needed = Math.ceil(first.getBoundingClientRect().bottom - top + panel.scrollTop)
      panel.style.setProperty('--first-match', (needed + 2) + 'px')

      // Only move to a new match while searching. Sorting, paging and browsing
      // should keep control of their own scroll positions.
      if (document.activeElement !== input) return
      panel.scrollTop = needed > panel.clientHeight
        ? Math.floor(first.getBoundingClientRect().top - top + panel.scrollTop)
        : 0
      revealResult(fields, input, panel, first)
    }

    fitCustomers()
    const observer = new ResizeObserver(fitCustomers)
    observer.observe(fields)
    observer.observe(input)
    return () => observer.disconnect()
  }, [directory.records, layout.view, loading, total])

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
    <section ref={results} className="customer-matches" aria-label="Matching customers">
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
