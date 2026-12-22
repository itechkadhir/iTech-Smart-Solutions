import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function currentTheme() {
  const theme = document.documentElement.dataset.theme
  if (theme === 'system') return systemDark.matches ? 'dark' : 'light'
  return theme || 'light'
}

export default function ThemePicker() {
  const [theme, setTheme] = useState(currentTheme)
  const dark = theme === 'dark'
  const Icon = dark ? Moon : Sun
  const label = dark ? 'Dark' : 'Light'
  const next = dark ? 'light' : 'dark'

  useEffect(() => {
    if (document.documentElement.dataset.theme !== 'system') return
    const sync = () => setTheme(currentTheme())
    systemDark.addEventListener('change', sync)
    return () => systemDark.removeEventListener('change', sync)
  }, [theme])

  function toggleTheme() {
    document.documentElement.dataset.theme = next
    setTheme(next)
    try {
      localStorage.setItem('itech-theme', next)
    } catch {
      // Keep the selection for this page if storage is unavailable.
    }
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`${label} theme. Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={toggleTheme}
    >
      <Icon size={17} aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}
