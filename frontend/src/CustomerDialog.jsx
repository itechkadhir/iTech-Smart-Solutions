import { useId, useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'

export default function CustomerDialog({
  title,
  icon: Icon,
  className,
  descriptionId,
  headerActions,
  saving,
  onClose,
  children,
}) {
  const titleId = useId()
  const dialog = useRef(null)

  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    modal.querySelector('input, [data-initial-focus]')?.focus()
    return () => modal.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      className={`customer-dialog ${className}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => (saving ? event.preventDefault() : onClose(event))}
    >
      <div className="line">
        <h2 id={titleId}>
          <Icon
            size={21}
            aria-hidden="true"
          />
          {title}
        </h2>
        {headerActions}
        <button
          type="button"
          aria-label="Close"
          disabled={saving}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
