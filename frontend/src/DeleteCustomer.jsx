import { DeleteDialog } from './RecordActions.jsx'
import { deleteCustomer } from './useRecords.js'

export default function DeleteCustomer({ customer, onClose, onDeleted }) {
  const name = customer.name || customer.contact || 'Unnamed customer'

  return (
    <DeleteDialog
      kind="customer"
      onClose={onClose}
      onDelete={() => deleteCustomer(customer.serial)}
      onDeleted={onDeleted}
    >
      This permanently removes <strong>{name}</strong> from Customer history
      and the New Ticket picker. Existing tickets keep their saved details.
    </DeleteDialog>
  )
}
