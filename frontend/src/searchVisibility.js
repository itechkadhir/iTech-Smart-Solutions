// The form and its results scroll independently. Keep the input in the
// available space above the footer, without scrolling the page or dialog.
export function resultRoom(fields, input, panel) {
  const above = panel.getBoundingClientRect().top - input.getBoundingClientRect().top
  return Math.max(44, Math.floor(fields.clientHeight - above - 3))
}

// Status messages have no option row to reveal. Scroll only the focused
// editor, and leave the user's position alone when the message already fits.
export function watchSearchStatus(fields, input, status) {
  function reveal() {
    if (document.activeElement !== input) return
    const view = fields.getBoundingClientRect()
    const top = view.top + fields.clientTop
    const room = Math.floor(input.getBoundingClientRect().top - top)
    const overflow = Math.ceil(status.getBoundingClientRect().bottom + 2 - top - fields.clientHeight)
    if (room > 0 && overflow > 0) fields.scrollTop += Math.min(room, overflow)
  }

  reveal()
  const observer = new ResizeObserver(reveal)
  observer.observe(fields)
  observer.observe(status)
  return () => observer.disconnect()
}

// Native scrollIntoView also moves the editor when navigating a short list.
export function scrollOption(panel, row) {
  const start = panel.getBoundingClientRect().top + panel.clientTop
  const rect = row.getBoundingClientRect()
  const offset = rect.top - start
  if (offset < 0 || rect.height > panel.clientHeight) panel.scrollTop += Math.floor(offset)
  else if (rect.bottom > start + panel.clientHeight)
    panel.scrollTop += Math.ceil(rect.bottom - start - panel.clientHeight)
  return Math.min(row.getBoundingClientRect().bottom, start + panel.clientHeight)
}

export function revealResult(fields, input, panel, row) {
  const bottom = scrollOption(panel, row)
  const view = fields.getBoundingClientRect()
  const allowance = Math.floor(input.getBoundingClientRect().top - view.top)
  const overflow = Math.max(0, Math.ceil(bottom - view.bottom))
  const shift = Math.min(overflow, allowance)
  if (shift) fields.scrollTop += shift
}
