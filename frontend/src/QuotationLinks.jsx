import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleCheck, FileText, Link2, Search, Unlink } from 'lucide-react'
import { requestLabel } from '../../shared/recordOptions.mjs'
import { useRead } from './useRecords.js'
import { earlierDraft, quoteTotals } from './quotation.js'
import { quotationOutput } from './quotationOutput.js'
import { QuotationView } from './QuotationHistory.jsx'
import { SavedDocumentActions } from './SavedTicketDocument.jsx'
import './QuotationLinks.css'

const dateLabel = (date) =>
  new Date(date + 'T12:00').toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })

export function ticketFields(ticket, reference) {
  return {
    ticketId: ticket.id,
    ticketCustomer: ticket.customer,
    ticketDate:
      ticket.ticketDate || new Date(+ticket.date + 330 * 60000).toISOString().slice(0, 10),
    reference: reference || ticket.id,
    name: ticket.name,
    contact: ticket.contact,
    mobile: ticket.mobile,
    email: ticket.email,
    address: ticket.address,
    gst: ticket.gst || '',
  }
}

export function TicketSearch({ draft, select, editing }) {
  const initial = useRef(draft).current
  const earlier = useRead('/quotations/tickets', {
    enabled:
      editing &&
      draft.ticketId === undefined &&
      !!initial.reference &&
      initial.reference.length <= 100,
    params: { term: initial.reference },
  })
  const prior = earlier.data?.find((row) => row.id === draft.reference && row.name === draft.name)
  const ticketId = draft.ticketId ?? prior?.id
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const list = useRef(null)
  const term = query.trim()
  const visible = open && !!term && !ticketId
  const { data, error, retry } = useRead('/quotations/tickets', {
    enabled: visible,
    params: { term },
    delay: 180,
  })

  if (ticketId)
    return (
      <div className="full quote-linked">
        <strong>
          <Link2 size={18} />
          {ticketId}
        </strong>
        <span>Ticket date &nbsp; {dateLabel(draft.ticketDate || prior.ticketDate)}</span>
        <b>
          <CircleCheck size={16} />
          Linked
        </b>
        <button
          type="button"
          onClick={() => {
            setQuery('')
            select(null, ticketId)
          }}
        >
          <Unlink size={16} />
          Unlink
        </button>
      </div>
    )

  function choose(row) {
    setOpen(false)
    select(row)
  }
  function keys(event) {
    if (event.key === 'Escape' && visible) {
      event.preventDefault()
      setOpen(false)
    }
    if (event.key === 'Enter' && visible && data?.[active]) {
      event.preventDefault()
      choose(data[active])
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    setOpen(true)
    if (!data?.length) return
    const index = (active + (event.key === 'ArrowDown' ? 1 : -1) + data.length) % data.length
    setActive(index)
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div
      className="full quote-ticket-search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <label>
        Search by ticket number (optional)
        <span>
          <Search size={17} />
          <input
            type="search"
            role="combobox"
            aria-expanded={visible}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={visible && data?.[active] ? listId + active : undefined}
            placeholder="Search by ticket number"
            maxLength={100}
            value={query}
            onFocus={() => setOpen(true)}
            onKeyDown={keys}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
              setOpen(true)
            }}
          />
        </span>
      </label>
      {visible &&
        (error ? (
          <div role="alert">
            {error}
            <button type="button" onClick={retry}>
              Retry
            </button>
          </div>
        ) : !data || !data.length ? (
          <p role="status">{data ? 'No matching tickets' : 'Searching tickets…'}</p>
        ) : (
          <div role="listbox" aria-label="Matching tickets" id={listId} ref={list}>
            {data.map((row, index) => (
              <button
                type="button"
                key={row.id}
                role="option"
                tabIndex={-1}
                id={listId + index}
                aria-selected={index === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(row)}
              >
                <strong>{row.id}</strong>
                <span>{row.name}</span>
                <b>{requestLabel(row.requestType)}</b>
                <time>{dateLabel(row.ticketDate)}</time>
              </button>
            ))}
          </div>
        ))}
    </div>
  )
}

export function LinkedQuotations({ ticketId }) {
  const [page, setPage] = useState(1)
  const [selection, setSelection] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(null)
  const { data, error, retry } = useRead('/quotations/history', {
    params: { ticketId, page, includeCounts: false },
  })
  async function output({ mode, quote, totals }) {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      await quotationOutput(mode, quote, totals)
    } catch (reason) {
      setFailure({ id: quote.id, message: reason.message })
    } finally {
      setBusy(false)
    }
  }
  if (error)
    return (
      <div role="alert">
        {error}
        <button onClick={retry}>Retry</button>
      </div>
    )
  if (!data) return <p role="status">Loading linked quotations…</p>
  return (
    <section className="saved-ticket-document linked-quotes" aria-label="Linked quotations">
      <div className="saved-doc-heading">
        <strong>
          <Link2 size={20} />
          Linked quotations <span>{data.total}</span>
        </strong>
      </div>
      {data.rows.map((record) => {
        const quote = record.legacy ? earlierDraft(record.quote) : record.quote
        const totals = quoteTotals(quote)
        return (
          <div key={quote.id} className="linked-quote-row">
            <div className="saved-doc-summary">
              <strong>
                <FileText size={18} />
                {quote.number}
              </strong>
              <time dateTime={quote.date}>{dateLabel(quote.date)}</time>
              <b className="linked-quote-amount">{totals.total || '—'}</b>
              <SavedDocumentActions
                kind="Quotation"
                busy={busy}
                onView={() => {
                  setFailure(null)
                  setSelection({ quote, totals, revision: record.revision })
                }}
                onExport={() => output({ mode: 'download', quote, totals })}
                onPrint={() => output({ mode: 'print', quote, totals })}
              />
            </div>
            {!selection && failure && failure.id === quote.id && <p role="alert">{failure.message}</p>}
          </div>
        )
      })}
      {(page > 1 || data.total > data.pageSize) && (
        <div className="line linked-quote-pages">
          <button type="button" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <button type="button" disabled={busy || page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
      {selection &&
        createPortal(
          <div className="tickets quote-history">
            <QuotationView
              selection={selection}
              busy={busy}
              error={failure?.message}
              onOutput={output}
              onClose={() => {
                setFailure(null)
                setSelection(null)
              }}
            />
          </div>,
          document.body,
        )}
    </section>
  )
}
