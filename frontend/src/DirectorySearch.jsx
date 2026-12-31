import { useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './DirectorySearch.css'

export function SearchInput({ placeholder, compactHint, fullWidthEm = 24, ...props }) {
  const input = useRef(null)
  const [short, setShort] = useState(false)

  useLayoutEffect(() => {
    if (!compactHint) return
    // The Clear customer button can change the available width without a window resize.
    const observer = new ResizeObserver(([entry]) => {
      // The observed content box already excludes the icon padding and borders.
      const fontSize = parseFloat(getComputedStyle(entry.target).fontSize)
      setShort(entry.contentRect.width < fullWidthEm * fontSize)
    })
    observer.observe(input.current)
    return () => observer.disconnect()
  }, [compactHint, fullWidthEm])

  return (
    <input
      type="search"
      {...props}
      ref={input}
      aria-description={compactHint && short ? placeholder : undefined}
      placeholder={compactHint && short ? compactHint : placeholder}
    />
  )
}

export default function DirectorySearch({
  label, value, onChange, placeholder = 'Name, phone, GST or email', compact, compactHint, fullWidthEm,
}) {
  return (
    <label className="directory-search">
      <Search size={17} aria-hidden="true" />
      <SearchInput
        aria-label={label}
        placeholder={placeholder}
        compactHint={compact ? label : compactHint}
        fullWidthEm={fullWidthEm}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
