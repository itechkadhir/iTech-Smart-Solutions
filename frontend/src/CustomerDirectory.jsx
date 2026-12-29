import { useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import DirectorySearch from './DirectorySearch.jsx'
import RecordTools, { CustomerTypeFilter, useView } from './RecordTools.jsx'
import CustomerForm from './CustomerForm.jsx'
import CustomerRow from './CustomerRow.jsx'
import CustomerImport from './CustomerImport.jsx'
import CustomerHistory from './CustomerHistory.jsx'
import DeleteCustomer from './DeleteCustomer.jsx'
import { setCustomerHidden } from './useRecords.js'
import CustomerPages from './CustomerPages.jsx'
import useCustomerRegister from './useCustomerRegister.js'
import './CustomerDirectory.css'
import './CustomerRegister.css'

export default function CustomerDirectory({ onDeleted }) {
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState({})
  const layout = useView('customers')
  const term = query.trim().toLowerCase()
  const directory = useCustomerRegister(term, options)
  const { records: results, loading, error, retry } = directory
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
        <h1>Customer Register</h1>
        <div className="customer-actions">
          <button
            className="secondary"
            aria-haspopup="dialog"
            onClick={() => openDialog('import')}
          >
            <FileText size={24} />
            Import Excel
          </button>
          <button
            className="primary"
            aria-haspopup="dialog"
            onClick={() => openDialog('add')}
          >
            <Plus size={24} />
            Add Customer
          </button>
        </div>
      </div>
      <section className="panel customer-directory">
        <div className="line directory-bar">
          <h2>Customer history</h2>
          <DirectorySearch
            label="Search customer history"
            placeholder="Search customers"
            value={query}
            onChange={setQuery}
          />
          <RecordTools
            register
            module="customers"
            options={options}
            layout={layout}
            onChange={setOptions}
          >
            <CustomerTypeFilter
              value={options.customerType ?? ''}
              onChange={customerType => setOptions({ ...options, customerType })}
            />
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
        <div className={layout.view === 'grid' ? 'customer-cards' : 'customer-list'}>
          {layout.view === 'list' && results.length > 0 && (
            <div className="customer-columns" aria-hidden="true">
              <span>Customer</span><span>Type</span><span>Contact number</span>
              <span>Email ID</span><span>Address</span><span>Actions</span>
            </div>
          )}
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
        <CustomerPages directory={directory} />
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
          onDeleted={action => {
            refresh(action === 'archive' ? 'Customer archived.' : 'Customer deleted.')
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
