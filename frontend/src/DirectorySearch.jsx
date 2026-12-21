import { Search } from 'lucide-react'
import './DirectorySearch.css'

export default function DirectorySearch({ label, value, onChange }) {
  return (
    <label className="directory-search">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder="Name, phone, GST or email"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
