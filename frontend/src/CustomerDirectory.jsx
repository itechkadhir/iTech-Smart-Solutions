import { useState } from 'react'
import { ChevronDown, FileSpreadsheet, ListFilter, UserPlus } from 'lucide-react'
import DirectorySearch from './DirectorySearch.jsx'
import RecordTools, { useView } from './RecordTools.jsx'
import CustomerForm from './CustomerForm.jsx'
import CustomerRow from './CustomerRow.jsx'
import CustomerImport from './CustomerImport.jsx'
import CustomerHistory from './CustomerHistory.jsx'
import DeleteCustomer from './DeleteCustomer.jsx'
import { setCustomerHidden } from './useRecords.js'
import Pagination from './Pagination.jsx'
import { useRecordPage } from './usePages.js'
import './CustomerDirectory.css'

export default function CustomerDirectory({ onDeleted }) {
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState({})
  const layout = useView('customers')
  const term = query.trim().toLowerCase()
  const directory = useRecordPage('/customers/search', {
    params: { term, history: true, ...options },
    delay: term ? 110 : 0,
  })
  const { records: results, loading, error, retry, total: count } = directory
  const [lastHidden, setLastHidden] = useState(null)
  const [updating, setUpdating] = useState(false)
  const [actionError, setActionError] = useState('')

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
    }
    directory.refresh()
  }

  async function changeVisibility(serial, hidden) {
    setUpdating(true)
    setMessage('')
    setActionError('')
    try {
      await setCustomerHidden(serial, hidden)
      setLastHidden(hidden ? serial : null)
      if (!hidden) setMessage('Customer restored to history.')
      directory.refresh()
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
        <h1>Customer</h1>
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
        <div className="line directory-bar">
          <h2>Customer history ({count})</h2>
          <DirectorySearch
            label="Search customer history"
            value={query}
            onChange={setQuery}
          />
          <RecordTools
            module="customers"
            options={options}
            layout={layout}
            onChange={setOptions}
          >
            <label className="record-sort" title="Filter by customer type">
              <ListFilter size={15} aria-hidden="true" />
              <b>{options.customerType || 'All'}</b>
              <ChevronDown size={14} aria-hidden="true" />
              <select
                aria-label="Filter by customer type"
                value={options.customerType ?? ''}
                onChange={(event) => setOptions({ ...options, customerType: event.target.value })}
              >
                <option value="">All</option>
                <option>Company</option>
                <option>Individual</option>
              </select>
            </label>
          </RecordTools>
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
        <Pagination label="Customer history pages" pagination={directory.pagination} />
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
            {query.trim() || options.customerType
              ? 'No matching customers.'
              : 'No customers to show.'}
          </p>
        )}
        <div className={layout.view === 'grid' ? 'customer-cards' : undefined}>
          {results.map((customer) => (
            <CustomerRow
              key={customer.customer}
              customer={customer}
              grid={layout.view === 'grid'}
              onOpen={openDialog}
              onDisable={() => changeVisibility(customer.serial, true)}
              disabled={updating || loading}
            />
          ))}
        </div>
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
          onStale={directory.retry}
          onDeleted={() => {
            refresh('Customer deleted.')
            onDeleted()
          }}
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
