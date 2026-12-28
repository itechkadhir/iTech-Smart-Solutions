import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { EllipsisVertical, Trash2 } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'

export function RowMenu({ name, menuLabel, actions, disabled, onChoose }) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const menu = useRef(null)
  const trigger = useRef(null)
  const initialFocus = useRef(0)

  useLayoutEffect(() => {
    if (!open) return
    const anchor = menu.current
    const panel = anchor.querySelector('[role="menu"]')
    const edge = 8
    const gap = 4

    function place() {
      const box = anchor.getBoundingClientRect()
      const viewport = document.documentElement
      const above = box.top - gap - edge
      const below = viewport.clientHeight - box.bottom - gap - edge
      // Include any rows already scrolled out of view when choosing a side.
      const fullHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const flip = below < fullHeight && above > below
      const right = Math.max(panel.offsetWidth + edge, Math.min(box.right, viewport.clientWidth - edge))
      panel.style.right = box.right - right + 'px'
      panel.style.maxHeight = Math.floor(flip ? above : below) + 'px'
      panel.style.top = flip ? 'auto' : box.height + gap + 'px'
      panel.style.bottom = flip ? box.height + gap + 'px' : 'auto'
    }

    place()
    const first = panel.querySelectorAll('[role="menuitem"]')[initialFocus.current]
    first.focus({ preventScroll: true })
    if (initialFocus.current) panel.scrollTop = panel.scrollHeight

    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(document.documentElement)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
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
    onChoose(action)
  }

  return (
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
          aria-label={menuLabel}
          className="customer-options"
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
  )
}

export function DeleteDialog({ kind, onClose, onDelete, onDeleted, children }) {
  const descriptionId = useId()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  async function confirmDelete() {
    setDeleting(true)
    setError('')
    try {
      await onDelete()
      onDeleted()
    } catch (err) {
      setError(err.message)
      setDeleting(false)
    }
  }

  return (
    <CustomerDialog
      title={`Delete ${kind}?`}
      icon={Trash2}
      className="delete-customer"
      descriptionId={descriptionId}
      saving={deleting}
      onClose={onClose}
    >
      <div className="delete-customer-body">
        <p id={descriptionId}>{children}</p>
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
            {deleting ? 'Deleting…' : 'Delete ' + kind}
          </button>
        </div>
      </div>
    </CustomerDialog>
  )
}
