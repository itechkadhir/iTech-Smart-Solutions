import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export function useUnloadWarning(pending) {
  useEffect(() => {
    if (!pending) return
    function warn(event) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pending])
}

export function useDiscardGuard(onClose, dirty) {
  const [changed, setChanged] = useState(false)
  const pending = dirty ?? changed
  useUnloadWarning(pending)
  const leaving = useRef(false)

  // Same-document Back/Forward navigation does not fire beforeunload.
  useLayoutEffect(() => {
    if (!pending) return
    const url = window.location.href
    function navigate(event) {
      if (leaving.current || window.location.href === url) return
      if (window.confirm('Discard unsaved changes?')) {
        leaving.current = true
        return
      }
      event.preventDefault()
      window.history.pushState(null, '', url)
    }
    window.addEventListener('itech:navigate', navigate)
    return () => window.removeEventListener('itech:navigate', navigate)
  }, [pending])

  function finish() {
    leaving.current = true
    onClose()
  }

  function close(event) {
    if (pending && !window.confirm('Discard unsaved changes?')) {
      event?.preventDefault()
      return
    }
    finish()
  }
  return { close, finish, markChanged: () => setChanged(true) }
}
