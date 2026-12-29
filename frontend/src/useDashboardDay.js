import { useEffect } from 'react'

// Find the first minute of the next date in this zone, including short or
// long days at daylight-saving transitions. Only the resulting timer runs.
function nextMidnight(format, now, day) {
  let low = Math.floor(now / 60000)
  let high = low + 26 * 60
  while (high - low > 1) {
    const minute = Math.floor((low + high) / 2)
    if (format.format(minute * 60000) === day) low = minute
    else high = minute
  }
  return high * 60000
}

export function useDashboardDay(active, timeZone, onChange) {
  useEffect(() => {
    if (!active) return
    const format = new Intl.DateTimeFormat('en-GB', { timeZone })
    let day = format.format(Date.now())
    let timer
    function check() {
      clearTimeout(timer)
      if (document.hidden) return
      const now = Date.now()
      const current = format.format(now)
      if (current !== day) {
        day = current
        onChange(day)
      }
      timer = setTimeout(check, nextMidnight(format, now, day) - now)
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
    }
  }, [active, timeZone, onChange])
}
