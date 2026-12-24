// Vite gives the entry module and stylesheet new URLs when their contents change.
function assets(page) {
  const entry = page.querySelector('script[type="module"][src^="/assets/index-"]')
  if (!entry) return null
  const style = page.querySelector('link[rel="stylesheet"][href^="/assets/index-"]')
  return [entry.getAttribute('src'), style?.getAttribute('href')].join('|')
}

function editing(page) {
  return page.querySelector('dialog[open], [role="dialog"], [aria-busy="true"]') ||
    page.activeElement?.matches('input, textarea, select, [contenteditable="true"]')
}

export function watchForUpdates() {
  const current = assets(document)
  if (!current) return

  let checking = false
  let lastCheck = 0
  let pending = false
  let idleTimer

  function applyWhenIdle() {
    clearTimeout(idleTimer)
    if (!pending || document.hidden) return
    idleTimer = setTimeout(() => {
      const board = document.querySelector('[data-tc]')?.shadowRoot
      if (!pending || document.hidden || !navigator.onLine || editing(document) || (board && editing(board))) return
      // Avoid repeated reloads if two edge locations briefly serve different builds.
      try {
        const key = 'itech-update-at'
        if (Date.now() - Number(sessionStorage.getItem(key)) < 60000) return
        sessionStorage.setItem(key, String(Date.now()))
      } catch {
        // Storage can be disabled.
      }
      window.location.reload()
    }, 4000)
  }

  async function check(event) {
    if (checking || document.hidden || !navigator.onLine) return
    clearTimeout(idleTimer)
    if (event?.type !== 'vite:preloadError' && Date.now() - lastCheck < 10000) {
      if (pending) applyWhenIdle()
      return
    }
    pending = false
    checking = true
    lastCheck = Date.now()
    try {
      const response = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
      if (!response.ok || response.redirected) return
      const page = new DOMParser().parseFromString(await response.text(), 'text/html')
      const latest = assets(page)
      if (!latest) return
      pending = latest !== current
      applyWhenIdle()
    } catch {
      // Try again on the next check if the server is restarting.
    } finally {
      checking = false
    }
  }

  // One watcher per staff page, outside the React component lifecycle.
  for (const name of ['focus', 'pageshow', 'online', 'vite:preloadError']) {
    window.addEventListener(name, check)
  }
  document.addEventListener('visibilitychange', check)
  for (const name of ['pointerdown', 'pointerup', 'keydown', 'input', 'focusout', 'close']) {
    document.addEventListener(name, applyWhenIdle, true)
  }
  setInterval(check, 60000)
  check()
}
