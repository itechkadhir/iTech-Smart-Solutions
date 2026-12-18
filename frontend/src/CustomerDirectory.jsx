import { useState } from 'react'
import { FileSpreadsheet, Search, UserPlus } from 'lucide-react'
import CustomerForm from './CustomerForm.jsx'
import CustomerRow from './CustomerRow.jsx'
import CustomerImport from './CustomerImport.jsx'
import CustomerHistory from './CustomerHistory.jsx'
import DeleteCustomer from './DeleteCustomer.jsx'
import { findCustomers } from './customers.js'
import { setCustomerHidden, useRecords } from './useRecords.js'
import './CustomerDirectory.css'

const pageSize = 8

export default function CustomerDirectory() {
  const { records, loading, error, retry } = useRecords('/customers')
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const [lastHidden, setLastHidden] = useState(null)
  const [updating, setUpdating] = useState(false)
  const [actionError, setActionError] = useState('')
  const visible = records.filter((row) => !row.hiddenFromHistory)
  const results = findCustomers(visible, query)

  function openDialog(mode, customer) {
    setMessage('')
    setActionError('')
    setDialog({ mode, customer })
  }

  function closeDialog() {
    setDialog(null)
  }

  function refresh(text) {
    closeDialog()
    setMessage(text)
    if (dialog?.mode === 'add' || dialog?.mode === 'import') {
      setQuery('')
      setLimit(pageSize)
    }
    retry()
  }

  async function changeVisibility(serial, hidden) {
    setUpdating(true)
    setMessage('')
    setActionError('')
    try {
      await setCustomerHidden(serial, hidden)
      setLastHidden(hidden ? serial : null)
      if (!hidden) setMessage('Customer restored to history.')
      retry()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setUpdating(false)
    }
  }

  function finishImport({ imported, skipped }) {
    refresh(
      `Imported ${imported}. Skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}.`,
    )
  }

  return (
    <div className="tickets customer-page">
      <div className="line">
        <h1>Add Customer</h1>
        <div className="customer-actions">
          <button
            className="secondary"
            aria-haspopup="dialog"
            onClick={() => openDialog('import')}
          >
            <FileSpreadsheet size={17} />
            Import Excel
          </button>
          <button
            className="primary"
            aria-haspopup="dialog"
            onClick={() => openDialog('add')}
          >
            <UserPlus size={17} />
            Add Customer
          </button>
        </div>
      </div>
      <section className="panel customer-directory">
        <div className="line">
          <h2>Customer history ({results.length})</h2>
          <label className="directory-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search customer history"
              placeholder="Name, phone, GST or email"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setLimit(pageSize)
              }}
            />
          </label>
        </div>
        {message && <p role="status">{message}</p>}
        {lastHidden && (
          <div
            className="history-notice"
            role="status"
          >
            <span>Customer hidden from history only.</span>
            <button
              type="button"
              disabled={updating}
              onClick={() => changeVisibility(lastHidden, false)}
            >
              Undo
            </button>
          </div>
        )}
        {actionError && <p role="alert">{actionError}</p>}
        {loading && <p role="status">Loading customers…</p>}
        {error && (
          <div
            className="line"
            role="alert"
          >
            {error}
            <button onClick={retry}>Retry</button>
          </div>
        )}
        {!loading && !error && !results.length && (
          <p>
            {query.trim()
              ? 'No matching customers.'
              : 'No customers to show.'}
          </p>
        )}
        {results.slice(0, limit).map((customer) => (
          <CustomerRow
            key={customer.customer}
            customer={customer}
            onOpen={openDialog}
            onDisable={() => changeVisibility(customer.serial, true)}
            disabled={updating || loading}
          />
        ))}
        {limit < results.length && (
          <button
            className="secondary"
            onClick={() => setLimit(limit + pageSize)}
          >
            Show more
          </button>
        )}
      </section>
      {dialog?.mode === 'view' && (
        <CustomerHistory
          customer={dialog.customer}
          onClose={closeDialog}
        />
      )}
      {(dialog?.mode === 'add' || dialog?.mode === 'edit') && (
        <CustomerForm
          customer={dialog.customer}
          onSaved={refresh}
          onClose={closeDialog}
        />
      )}
      {dialog?.mode === 'delete' && (
        <DeleteCustomer
          customer={dialog.customer}
          onClose={closeDialog}
          onDeleted={() => refresh('Customer deleted.')}
        />
      )}
      {dialog?.mode === 'import' && (
        <CustomerImport
          onClose={closeDialog}
          onImported={finishImport}
        />
      )}
    </div>
  )
}
