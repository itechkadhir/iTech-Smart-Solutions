import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import './ChoicePicker.css'
import { useFieldMenu } from './useFieldMenu.js'

export default function ChoicePicker({ label, name, value, options, onChange, icon: Icon }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const menu = useFieldMenu(trigger, open)
  const menuId = useId()
  const selected = options.find(option => option.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return

    const field = trigger.current.parentElement
    field.scrollIntoView({ block: 'nearest' })

    function dismiss(event) {
      if (!field.contains(event.target)) setOpen(false)
    }

    function cancel(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        trigger.current.focus({ preventScroll: true })
      }
    }

    document.addEventListener('click', dismiss)
    document.addEventListener('keydown', cancel)
    return () => {
      document.removeEventListener('click', dismiss)
      document.removeEventListener('keydown', cancel)
    }
  }, [open])

  function choose(next) {
    setOpen(false)
    trigger.current.focus({ preventScroll: true })
    onChange(next)
  }

  return (
    <>
      <label className={Icon ? 'theme-picker' : 'choice-field'}>
        {Icon ? (
          <>
            <Icon size={17} aria-hidden="true" />
            <span aria-hidden="true">{selected.label}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </>
        ) : label}
        <select
          name={name}
          aria-label={label}
          value={selected.value}
          onChange={event => onChange(event.target.value)}
        >
          {options.map(option => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
      <div className={Icon ? 'mobile-choice theme-choice' : 'mobile-choice'}>
        {!Icon && <span>{label}</span>}
        <button
          type="button"
          aria-label={`${label}: ${selected.label}`}
          ref={trigger}
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onClick={() => setOpen(!open)}
        >
          {Icon ? <Icon size={18} /> : <>{selected.label}<ChevronDown size={16} /></>}
        </button>
        {open && (
          <div ref={menu} className="choice-options" id={menuId} role="group" aria-label={label}>
            {options.map(option => (
              <button
                type="button"
                key={option.value}
                aria-pressed={option.value === selected.value}
                onClick={() => choose(option.value)}
              >
                {option.icon && <option.icon size={18} />}
                {option.label}
                {option.value === selected.value && <Check size={18} />}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
