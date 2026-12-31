import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { scrollOption } from './searchVisibility.js'
import { useFieldMenu } from './useFieldMenu.js'

export default function ProductSearch({
  icon: Icon = ChevronDown, label, options, value, selected, required, onChange, allowCustom = false,
}) {
  const listId = useId()
  const input = useRef(null)
  const [open, setOpen] = useState(false)
  const menu = useFieldMenu(input, open)
  const [index, setIndex] = useState(-1)
  const [term, setTerm] = useState('')
  const matches = open ? options.filter((item) => item.name.toLowerCase().includes(term)) : []
  const active = matches[index]

  useEffect(() => {
    input.current.setCustomValidity(
      value && !selected && !allowCustom ? 'Choose a matching option from the list.' : '',
    )
  }, [value, selected, allowCustom])

  function choose(item) {
    onChange(item.name, item)
    setOpen(false)
    setTerm('')
  }

  function keyDown(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (active) choose(active)
      else setOpen(false)
    } else if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      const down = event.key === 'ArrowDown'
      const next =
        open && index >= 0 && matches.length
          ? (index + (down ? 1 : -1) + matches.length) % matches.length
          : down
            ? 0
            : matches.length - 1
      setOpen(true)
      setIndex(next)
      requestAnimationFrame(() => {
        const panel = menu.current
        const row = document.getElementById(listId + '-' + next)
        if (!panel || !row) return
        if (panel.closest('.quotation-editor')) scrollOption(panel, row)
        else row.scrollIntoView({ block: 'nearest' })
      })
    }
  }

  function search(text) {
    setOpen(true)
    setIndex(allowCustom ? -1 : 0)
    setTerm(text.trim().toLowerCase())
    onChange(text, null)
  }

  function finishSearch() {
    // An exact prefix such as Laptop must not narrow a longer search while typing.
    const name = value.trim().toLowerCase()
    const exact =
      !allowCustom && !selected && name ? options.filter((item) => item.name.toLowerCase() === name) : []
    if (exact.length === 1) choose(exact[0])
    else setOpen(false)
  }

  return (
    <div className="product-search">
      <label>
        {label}
        <span>
          <input
            ref={input}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={active ? listId + '-' + index : undefined}
            autoComplete="off"
            placeholder={allowCustom ? 'Search or type a name' : 'Search…'}
            maxLength={allowCustom ? 255 : undefined}
            required={required}
            value={value}
            onFocus={(event) => {
              event.target.select()
              setTerm('')
              setIndex(-1)
              setOpen(true)
            }}
            onClick={() => setOpen(true)}
            onBlur={finishSearch}
            onKeyDown={keyDown}
            onChange={(event) => search(event.target.value)}
          />
          <Icon size={15} aria-hidden="true" />
        </span>
      </label>
      {open && (
        <div ref={menu} className="choice-options" role="listbox" id={listId} aria-label={label}>
          {!matches.length && <p>{allowCustom ? 'Use the typed name' : 'No matches'}</p>}
          {matches.map((item, i) => (
            <button
              key={item.id}
              id={listId + '-' + i}
              type="button"
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
            >
              {item.name}{item.department && ' · ' + item.department}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
