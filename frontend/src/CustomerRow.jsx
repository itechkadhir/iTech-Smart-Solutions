import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { EllipsisVertical, Eye, EyeOff, Pencil, Trash2 } from 'lucide-react'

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
  const [open, setOpen] = useState(false)
  const [above, setAbove] = useState(false)
  const menuId = useId()
  const menu = useRef(null)
  const trigger = useRef(null)
  const initialFocus = useRef(0)
  const name = customer.name || customer.contact || 'Unnamed customer'

  useLayoutEffect(() => {
    if (open) {
      const panel = menu.current.querySelector('[role="menu"]')
      const { top, bottom } = trigger.current.getBoundingClientRect()
      const below = window.innerHeight - bottom
      setAbove(below < panel.offsetHeight + 8 && top > below)
      const items = panel.querySelectorAll('[role="menuitem"]')
      items[initialFocus.current].focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function dismiss(event) {
      if (!menu.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  function toggleMenu(index = 0) {
    initialFocus.current = index
    setOpen(!open)
  }

  function closeMenu() {
    setOpen(false)
    trigger.current.focus()
  }

  function handleKey(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      closeMenu()
      return
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    if (!open) {
      toggleMenu(event.key === 'ArrowDown' ? 0 : actions.length - 1)
      return
    }
    const buttons = menu.current.querySelectorAll('[role="menuitem"]')
    const current = Array.from(buttons).indexOf(event.target)
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = (current + step + buttons.length) % buttons.length
    buttons[next].focus()
  }

  function choose(action) {
    closeMenu()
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
        <span>{customer.mobile || customer.email || customer.gst}</span>
        {grid && customer.mobile && customer.email && <span>{customer.email}</span>}
        {grid && (customer.mobile || customer.email) && customer.gst && <span>{customer.gst}</span>}
      </button>
      <div
        ref={menu}
        className="customer-menu"
        onKeyDown={handleKey}
      >
        <button
          ref={trigger}
          type="button"
          className="customer-menu-trigger"
          aria-label={`Actions for ${name}`}
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-haspopup="menu"
          disabled={disabled}
          onClick={() => toggleMenu()}
        >
          <EllipsisVertical size={20} />
        </button>
        {open && (
          <div
            id={menuId}
            role="menu"
            aria-label="Customer actions"
            className={
              above ? 'customer-options above' : 'customer-options'
            }
          >
            {actions.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="menuitem"
                data-action={key}
                aria-haspopup={key === 'disable' ? undefined : 'dialog'}
                onClick={() => choose(key)}
              >
                <Icon
                  size={16}
                  aria-hidden="true"
                />
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  )
}
