import { useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './DirectorySearch.css'

export default function DirectorySearch({
  label, value, onChange, placeholder = 'Name, phone, GST or email', compact,
}) {
  const input = useRef(null)
  const [short, setShort] = useState(false)

  useLayoutEffect(() => {
    if (!compact) return
    // The Clear customer button can change the available width without a window resize.
    const observer = new ResizeObserver(([entry]) => {
      const style = getComputedStyle(entry.target)
      const available = entry.target.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      // The full customer hint takes about 23em in the app font.
      setShort(available < 24 * parseFloat(style.fontSize))
    })
    observer.observe(input.current)
    return () => observer.disconnect()
  }, [compact])

  return (
    <label className="directory-search">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        ref={input}
        aria-description={compact && short ? placeholder : undefined}
        placeholder={compact && short ? label : placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
