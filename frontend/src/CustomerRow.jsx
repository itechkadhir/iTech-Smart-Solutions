import { Eye, EyeOff, Pencil, Trash2 } from 'lucide-react'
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
  const name = customer.name || customer.contact || 'Unnamed customer'

  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()
  const mobile = (customer.mobile || '').replace(/^(\d{5})(\d{5})$/, '$1 $2')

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
        <strong title={name}><i aria-hidden="true">{initials}</i><b>{name}</b></strong>
        <span className="customer-type" data-type={customer.type}>{customer.type}</span>
        <span title={customer.mobile}>{mobile || '—'}</span>
        <span title={customer.email}>{customer.email || '—'}</span>
        <span title={customer.address}>{customer.address || '—'}</span>
        {grid && customer.gst && <span>{customer.gst}</span>}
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
