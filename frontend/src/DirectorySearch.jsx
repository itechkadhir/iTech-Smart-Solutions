import { useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './DirectorySearch.css'

const customerHint = 'Name, phone, GST or email'

function compactCustomerHint(width) {
  return width < 224 ? 'Name, tel, GST, email' : ''
}

export default function DirectorySearch({
  label, value, onChange, placeholder = customerHint,
  compactHint = placeholder === customerHint ? compactCustomerHint : null,
}) {
  const input = useRef(null)
  const [shortHint, setShortHint] = useState('')

  useLayoutEffect(() => {
    if (!compactHint) return
    const field = input.current
    if (compactHint === compactCustomerHint) {
      const observer = new ResizeObserver(([entry]) => setShortHint(compactHint(entry.contentRect.width)))
      observer.observe(field)
      return () => observer.disconnect()
    }
    function update() {
      const style = getComputedStyle(field)
      const width = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setShortHint(compactHint(width, style, placeholder))
    }
    const observer = new ResizeObserver(update)
    observer.observe(field)
    document.fonts.addEventListener('loadingdone', update)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', update)
    }
  }, [compactHint, placeholder])

  return (
    <label className="directory-search">
      <Search size={17} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        aria-label={label}
        aria-description={compactHint && shortHint ? placeholder : undefined}
        placeholder={(compactHint && shortHint) || placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
