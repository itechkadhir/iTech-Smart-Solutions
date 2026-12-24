import { useState } from 'react'
import { DeleteDialog } from './RecordActions.jsx'
import { deleteCustomer, useRead } from './useRecords.js'

export default function DeleteCustomer({ customer, onClose, onDeleted, onStale }) {
  const name = customer.name || customer.contact || 'Unnamed customer'
  const { data, error } = useRead(`/customers/${customer.serial}/deletion`)
  const [conflict, setConflict] = useState('')

  // Take the snapshot before showing the confirmation, never when the user confirms.
  if (!data && !error) return null
  const changed = !data?.deleteVersion || data.editVersion !== customer.editVersion

  async function remove() {
    try {
      await deleteCustomer(customer.serial, data.deleteVersion)
    } catch (err) {
      if (err.status === 409 || err.status === 404) {
        setConflict(err.message)
        onStale()
      }
      throw err
    }
  }

  return (
    <DeleteDialog
      kind="customer"
      blockedReason={error || conflict || (changed && 'Customer changed. Close this dialog and review the latest details.')}
      onClose={() => {
        if (changed) onStale()
        onClose()
      }}
      onDelete={remove}
      onDeleted={onDeleted}
    >
      This permanently removes <strong>{name}</strong> from Customer history
      and the New Ticket picker, along with their tickets, service reports, signatures,
      feedback and ticket product details. Older tickets that match multiple customers are kept.
    </DeleteDialog>
  )
}
