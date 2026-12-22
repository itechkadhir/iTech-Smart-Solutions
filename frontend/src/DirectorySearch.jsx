import { useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './DirectorySearch.css'

const customerHint = 'Name, phone, GST or email'

export default function DirectorySearch({ label, value, onChange, placeholder = customerHint }) {
  const input = useRef(null)
  const [compact, setCompact] = useState(false)

  useLayoutEffect(() => {
    if (placeholder !== customerHint) return
    const observer = new ResizeObserver(([entry]) => {
      // Allow for the full hint and the browser's search clear button.
      setCompact(entry.contentRect.width < 224)
    })
    observer.observe(input.current)
    return () => observer.disconnect()
  }, [placeholder])

  const shorten = compact && placeholder === customerHint
  return (
    <label className="directory-search">
      <Search size={17} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        aria-label={label}
        aria-description={shorten ? customerHint : undefined}
        placeholder={shorten ? 'Name, tel, GST, email' : placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
