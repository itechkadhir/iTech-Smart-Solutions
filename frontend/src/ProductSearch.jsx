import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

export function useProductOptions(data) {
  return useMemo(() => {
    if (!data) return []
    const groups = new Map(data.categories.map((item) => [item.id, item.name]))
    return data.products.map((item) => ({ ...item, group: groups.get(item.categoryId) }))
  }, [data])
}

export default function ProductSearch({
  label, options, value, selected, required, onChange, allowCustom = false,
}) {
  const listId = useId()
  const input = useRef(null)
  const [open, setOpen] = useState(false)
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
      requestAnimationFrame(() =>
        document.getElementById(listId + '-' + next)?.scrollIntoView({ block: 'nearest' }),
      )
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
          <ChevronDown size={15} aria-hidden="true" />
        </span>
      </label>
      {open && (
        <div className="choice-options" role="listbox" id={listId} aria-label={label}>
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
              {item.name}
              {item.group && <small>{item.group}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
