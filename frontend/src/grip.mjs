// Shared pointer and keyboard gestures for Tasks and the portal layout.
export function bindGrip(g, root, getTargets, onDrop, onKey, signal) {
  const listen = (type, handler) => g.addEventListener(type, handler, signal && { signal })
  let active = null,
    timer = null,
    chosen = null
  const find = (e) => {
    const hit = root.elementFromPoint?.(e.clientX, e.clientY) ??
      document.elementFromPoint(e.clientX, e.clientY)
    if (!hit) return null
    return getTargets()
      .filter((x) => x === hit || x.contains(hit))
      .reduce((best, x) => (!best || best.contains(x) ? x : best), null)
  }
  const clean = () => {
    clearTimeout(timer)
    if (chosen) chosen.classList.remove('target')
    g.classList.remove('dragging')
    active = null
    chosen = null
  }
  listen('pointerdown', (e) => {
    if (e.button !== 0 || active) return
    active = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ready: e.pointerType === 'mouse',
      moved: false,
    }
    g.setPointerCapture(e.pointerId)
    if (!active.ready)
      timer = setTimeout(() => {
        if (active) {
          active.ready = true
          g.classList.add('dragging')
        }
      }, 420)
  })
  listen('pointermove', (e) => {
    if (active?.id !== e.pointerId) return
    const distance = Math.hypot(e.clientX - active.x, e.clientY - active.y)
    if (!active.ready) {
      if (distance > 9) clean()
      return
    }
    if (distance < 5 && !active.moved) return
    active.moved = true
    g.classList.add('dragging')
    const x = find(e)
    if (chosen !== x) {
      chosen?.classList.remove('target')
      chosen = x
      chosen?.classList.add('target')
    }
  })
  listen('pointerup', (e) => {
    if (active?.id !== e.pointerId) return
    const target = active.ready && active.moved ? find(e) : null
    clean()
    if (target) onDrop(target, e)
  })
  listen('pointercancel', clean)
  listen('lostpointercapture', clean)
  listen('keydown', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      onKey?.(e.key)
    }
    if (e.key === 'Escape') clean()
  })
  return clean
}
