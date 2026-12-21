import { useLayoutEffect, useRef, useState } from 'react'

// Keep a scroll-sized placeholder for distant groups. Measure real heights after
// wrapping, and never remove the group containing the keyboard focus.
export default function RowWindow({ first, count, activity = false, grid = false, children }) {
  const container = useRef(null)
  const heights = useRef({ list: 0, grid: 0 })
  const mode = grid ? 'grid' : 'list'
  const nearby = useRef(first)
  const focus = useRef(null)
  const [visible, setVisible] = useState(first || !window.IntersectionObserver)

  useLayoutEffect(() => {
    if (!window.IntersectionObserver) return
    const element = container.current
    const observer = new IntersectionObserver(
      ([entry]) => {
        nearby.current = entry.isIntersecting
        if (!element.contains(document.activeElement)) setVisible(entry.isIntersecting)
      },
      { root: element.closest('dialog'), rootMargin: '850px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!visible) return
    const element = container.current
    const resize = new ResizeObserver(() => {
      if (element.offsetHeight) heights.current[mode] = element.offsetHeight
    })
    resize.observe(element)
    function restoreFocus() {
      if (!focus.current) return
      const buttons = element.querySelectorAll('button')
      const button = focus.current === 'last' ? buttons[buttons.length - 1] : buttons[0]
      if (!button) return
      focus.current = null
      button.focus()
    }
    restoreFocus()
    // A distant ticket page may arrive after keyboard focus entered its placeholder.
    const observer = focus.current && new MutationObserver(restoreFocus)
    observer?.observe(element, { childList: true })
    return () => {
      resize.disconnect()
      observer?.disconnect()
    }
  }, [visible, mode])

  function enter(event) {
    if (visible || activity) return
    const from = event.relatedTarget
    const backwards =
      from &&
      container.current.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING
    focus.current = backwards ? 'last' : 'first'
    setVisible(true)
  }

  function leave(event) {
    if (event.relatedTarget) focus.current = null
    if (!nearby.current && !container.current.contains(event.relatedTarget))
      setVisible(false)
  }

  const estimate = activity ? 100 : window.innerWidth < 1080 ? 244 : 133
  const style = {}
  const measured = heights.current[mode] || count * estimate
  if (!visible) style.height = measured
  if (visible && !activity)
    style['--row-estimate'] = measured + 'px'
  if (!first && activity) style.marginTop = 8
  if (!first && !activity && !grid) style.borderTop = '1px solid var(--border)'
  return (
    <div
      ref={container}
      style={style}
      tabIndex={visible || activity ? undefined : 0}
      onFocus={enter}
      onBlur={leave}
    >
      {visible && children()}
    </div>
  )
}
