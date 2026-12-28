import { useCallback, useEffect, useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { bindGrip } from './grip.mjs'
import './LayoutGrip.css'

function readOrder(key, defaults) {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(saved)) {
      const known = saved.filter(id => defaults.includes(id))
      if (key === 'itech-order-navigation' && defaults.includes('amc') && !known.includes('amc') && known.includes('tickets')) {
        known.splice(known.indexOf('tickets') + 1, 0, 'amc')
      }
      return [...new Set([...known, ...defaults])]
    }
  } catch {
    // Ignore invalid or unavailable browser preferences.
  }
  return defaults
}

export function useLayoutOrder(group, defaults) {
  const key = 'itech-order-' + group
  const [order, setOrder] = useState(() => readOrder(key, defaults))

  const move = useCallback((from, to) => {
    const start = order.indexOf(from)
    const end = order.indexOf(to)
    if (start < 0 || end < 0 || start === end) return

    const next = [...order]
    next.splice(start, 1)
    next.splice(end, 0, from)
    setOrder(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Keep the current layout usable when browser storage is disabled.
    }
  }, [key, order])

  return { order, move }
}

export default function LayoutGrip({ label, onMove }) {
  const handle = useRef(null)

  useEffect(() => {
    const button = handle.current
    const item = button.closest('[data-layout-item]')
    const controller = new AbortController()
    // Limit each gesture to its own list, including nested dashboard shortcuts.
    const items = () => Array.from(item.parentElement.children)
      .filter(child => child.hasAttribute('data-layout-item'))

    function moveTo(target) {
      if (!target || target === item) return
      onMove(item.dataset.layoutItem, target.dataset.layoutItem)
      requestAnimationFrame(() => button.focus())
    }

    function step(key) {
      const rows = items()
      const delta = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1
      moveTo(rows[rows.indexOf(item) + delta])
    }

    const clean = bindGrip(
      button,
      document,
      () => items().filter(row => row !== item),
      moveTo,
      step,
      controller.signal,
    )
    return () => {
      controller.abort()
      clean()
    }
  }, [onMove])

  return (
    <button
      ref={handle}
      type="button"
      className="layout-grip"
      aria-label={`Move ${label}; use arrow keys to move`}
      title="Drag to move, press and hold on touch, or use arrow keys"
    >
      <GripVertical size={17} aria-hidden="true" />
    </button>
  )
}
