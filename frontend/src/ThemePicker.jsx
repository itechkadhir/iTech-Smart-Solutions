import ChoicePicker from './ChoicePicker'
import { useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

const themes = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
}

export default function ThemePicker() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'light')

  function changeTheme(next) {
    document.documentElement.dataset.theme = next
    setTheme(next)
    try {
      localStorage.setItem('itech-theme', next)
    } catch {
      // Keep the selection for this page if storage is unavailable.
    }
  }

  return (
    <ChoicePicker
      label="Theme"
      icon={themes[theme].icon}
      value={theme}
      onChange={changeTheme}
      options={Object.entries(themes).map(([value, option]) => ({ value, ...option }))}
    />
  )
}
