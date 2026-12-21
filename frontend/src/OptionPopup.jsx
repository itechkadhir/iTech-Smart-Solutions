import { useState } from 'react'
import { Check, ChevronDown, ClipboardList } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import './OptionPopup.css'

export default function OptionPopup({
  label,
  name,
  value,
  options,
  onChange,
  placeholder = 'Not specified',
  clearable = false,
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.value === value)
  const display = selected?.label ?? (value || placeholder)
  const initial = selected ?? options[0]

  function choose(next) {
    setOpen(false)
    onChange(next)
  }

  return (
    <div className="option-field" onCancel={event => event.stopPropagation()}>
      {name && <input type="hidden" name={name} value={value} />}
      <label>
        {label}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${label}: ${display}`}
          onClick={() => setOpen(true)}
        >
          <span>{display}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </label>
      {open && (
        <CustomerDialog
          title={`Select ${label.toLowerCase()}`}
          icon={ClipboardList}
          className="option-popup"
          onClose={() => setOpen(false)}
        >
          <div className="popup-options">
            {options.map(option => (
              <button
                key={option.value}
                type="button"
                aria-pressed={option === selected}
                data-initial-focus={option === initial || undefined}
                onClick={() => choose(option.value)}
              >
                {option.label}
                {option === selected && <Check size={17} aria-hidden="true" />}
              </button>
            ))}
            {clearable && value && (
              <button type="button" onClick={() => choose('')}>Clear selection</button>
            )}
          </div>
        </CustomerDialog>
      )}
    </div>
  )
}
