import { useState } from 'react'
import { ChevronDown, Monitor, Moon, Sun } from 'lucide-react'

const themes = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
}

export default function ThemePicker() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'light')
  const { icon: Icon, label } = themes[theme]

  function changeTheme(event) {
    const next = event.target.value
    document.documentElement.dataset.theme = next
    setTheme(next)
    try {
      localStorage.setItem('itech-theme', next)
    } catch {
      // Keep the selection for this page if storage is unavailable.
    }
  }

  return (
    <label className="theme-picker" title="Change theme">
      <Icon size={17} aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
      <ChevronDown size={15} aria-hidden="true" />
      <select aria-label="Theme" value={theme} onChange={changeTheme}>
        {Object.entries(themes).map(([value, option]) => (
          <option key={value} value={value}>{option.label}</option>
        ))}
      </select>
    </label>
  )
}
