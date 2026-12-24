import { useEffect } from 'react'

// Guard same-document history changes as well as full page exits.
export default function useDraftNavigation(dialog, onClose, canClose, shouldWarn) {
  useEffect(() => {
    const previous = window.location.href
    function navigate(event) {
      if (!dialog.current?.open) return
      const destination = event.destination
      if (destination && (!destination.sameDocument || !event.cancelable)) return
      if ((destination?.url ?? window.location.href) === previous) return
      if (canClose()) {
        dialog.current.close()
        onClose(true)
      } else if (destination) {
        event.preventDefault()
      } else {
        event.stopImmediatePropagation()
        window.history.replaceState(window.history.state, '', previous)
      }
    }
    function warn(event) {
      if (dialog.current?.open && shouldWarn()) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.navigation?.addEventListener('navigate', navigate)
    window.addEventListener('popstate', navigate, true)
    window.addEventListener('hashchange', navigate, true)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.navigation?.removeEventListener('navigate', navigate)
      window.removeEventListener('popstate', navigate, true)
      window.removeEventListener('hashchange', navigate, true)
      window.removeEventListener('beforeunload', warn)
    }
  })
}
