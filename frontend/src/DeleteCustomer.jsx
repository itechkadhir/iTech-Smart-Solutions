import { useId, useState } from 'react'
import { Trash2 } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { deleteCustomer } from './useRecords.js'

export default function DeleteCustomer({ customer, onClose, onDeleted }) {
  const descriptionId = useId()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const name = customer.name || customer.contact || 'Unnamed customer'

  async function confirmDelete() {
    setDeleting(true)
    setError('')
    try {
      await deleteCustomer(customer.serial)
      onDeleted()
    } catch (err) {
      setError(err.message)
      setDeleting(false)
    }
  }

  return (
    <CustomerDialog
      title="Delete customer?"
      icon={Trash2}
      className="delete-customer"
      descriptionId={descriptionId}
      saving={deleting}
      onClose={onClose}
    >
      <div className="delete-customer-body">
        <p id={descriptionId}>
          This permanently removes <strong>{name}</strong> (No.{' '}
          {customer.serial}) from Customer history and the New Ticket
          picker. Existing tickets keep their saved details.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button
            type="button"
            data-initial-focus
            disabled={deleting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="confirm-delete"
            disabled={deleting}
            onClick={confirmDelete}
          >
            {deleting ? 'Deleting…' : 'Delete customer'}
          </button>
        </div>
      </div>
    </CustomerDialog>
  )
}
