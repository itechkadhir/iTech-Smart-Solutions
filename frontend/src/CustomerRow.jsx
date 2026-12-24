import { Eye, EyeOff, Pencil, Trash2 } from 'lucide-react'
import { customerGst } from './customers.js'
import { RowMenu } from './RecordActions.jsx'

const actions = [
  { key: 'view', label: 'View', icon: Eye },
  { key: 'edit', label: 'Edit', icon: Pencil },
  { key: 'disable', label: 'Disable', icon: EyeOff },
  { key: 'delete', label: 'Delete', icon: Trash2 },
]

export default function CustomerRow({
  customer,
  onOpen,
  onDisable,
  disabled,
  grid,
}) {
  const gst = customerGst(customer)
  const name = customer.name || customer.contact || 'Unnamed customer'

  function choose(action) {
    if (action === 'disable') onDisable()
    else onOpen(action, customer)
  }

  return (
    <article className="customer-row">
      <button
        type="button"
        className="customer-summary"
        aria-haspopup="dialog"
        onClick={() => onOpen('view', customer)}
      >
        <strong>{name}</strong>
        <span>{customer.mobile || customer.email || gst}</span>
        {grid && customer.mobile && customer.email && <span>{customer.email}</span>}
        {grid && (customer.mobile || customer.email) && gst && <span>{gst}</span>}
      </button>
      <RowMenu
        name={name}
        menuLabel="Customer actions"
        actions={actions}
        disabled={disabled}
        onChoose={choose}
      />
    </article>
  )
}
