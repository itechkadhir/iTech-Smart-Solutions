import { useState } from 'react'
import { Check, Pencil, UserPlus } from 'lucide-react'
import { mobileError, validCustomerMobile } from '../../shared/recordOptions.mjs'
import CustomerDialog from './CustomerDialog.jsx'
import { customerFields } from './customerWorkbook.js'
import { editCustomer, saveCustomers } from './useRecords.js'

export default function CustomerForm({ customer, onSaved, onClose }) {
  const editing = Boolean(customer)
  const [customerType, setCustomerType] = useState(customer?.type ?? 'Company')
  const hideGst = customerType === 'Individual'
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event) {
    event.preventDefault()
    const form = event.currentTarget
    const details = Object.fromEntries(new FormData(form))
    if (!Object.values(details).some((value) => value.trim())) {
      setError('Enter at least one customer detail to save a record.')
      return
    }

    if (details.mobile.trim() !== customer?.mobile && !validCustomerMobile(details.mobile)) {
      setError(mobileError)
      return
    }

    details.type = customerType
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await editCustomer(customer.serial, details, customer.editVersion)
        onSaved('Customer updated.')
        return
      }

      const result = await saveCustomers([details])
      if (!result.imported) {
        setError(
          'This customer already exists. New Ticket search also finds customers hidden from history.',
        )
        return
      }
      onSaved('Customer saved.')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <CustomerDialog
      title={editing ? 'Edit customer' : 'Add Customer'}
      icon={editing ? Pencil : UserPlus}
      className={editing ? 'edit-customer-dialog' : 'add-customer-dialog'}
      saving={saving}
      onClose={onClose}
    >
      <form
        className="customer-form"
        onSubmit={save}
      >
        <fieldset disabled={saving}>
          <label>
            Customer type
            <select
              data-initial-focus
              value={customerType}
              onChange={(event) => setCustomerType(event.target.value)}
            >
              <option>Company</option>
              <option>Individual</option>
            </select>
          </label>
          {customerFields.map(({ key, label, input, max = 255 }) => (
            <label key={key} hidden={hideGst && key === 'gst'}>
              {label}
              {input === 'textarea' ? (
                <textarea
                  name={key}
                  defaultValue={customer?.[key] ?? ''}
                  maxLength={max}
                  rows={3}
                />
              ) : (
                <input
                  name={key}
                  defaultValue={customer?.[key] ?? ''}
                  type={input || 'text'}
                  disabled={hideGst && key === 'gst'}
                  maxLength={max}
                />
              )}
            </label>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="primary"
            type="submit"
            disabled={saving}
          >
            <Check size={17} />
            {saving
              ? 'Saving…'
              : editing
                ? 'Save changes'
                : 'Save customer'}
          </button>
        </div>
      </form>
    </CustomerDialog>
  )
}
