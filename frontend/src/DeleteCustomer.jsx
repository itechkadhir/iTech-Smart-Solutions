import DeleteReview from './DeleteReview.jsx'
import { deleteCustomer } from './useRecords.js'

export default function DeleteCustomer({ customer, onClose, onDeleted }) {
  const name = customer.name || customer.contact || 'Unnamed customer'

  return (
    <DeleteReview
      kind="customer"
      path={'/customers/' + customer.serial}
      onClose={onClose}
      onConfirm={async confirmation => {
        await deleteCustomer(customer, confirmation)
        onDeleted(confirmation.action)
      }}
    >
      {archive => archive ? (
        <>Archive <strong>{name}</strong> and remove them from the Customer Register and new customer selections? Existing tickets and documents are kept.</>
      ) : (
        <>Permanently delete <strong>{name}</strong> from the Customer Register and new customer selections? No tickets or documents will be deleted.</>
      )}
    </DeleteReview>
  )
}
