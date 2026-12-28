import { useLayoutEffect, useRef } from 'react'

// Form headers and footers sit outside the scrolling area that clips these lists.
export function useFieldMenu(trigger, open) {
  const menu = useRef(null)
  useLayoutEffect(() => {
    if (!open) return
    const field = trigger.current
    const panel = menu.current
    const area = field.closest('.ticket-fields, .report-editor')
    if (!area || !panel) return

    const keepOptionVisible = panel.matches('[role="listbox"]') &&
      field.closest('.service-report, .quotation-editor')
    const reportProducts = keepOptionVisible && area.matches('.report-editor')
    const gap = 3
    let previousScroll
    let tallestOption = 0

    function measureOptions() {
      // A wrapped product can be taller than the first and last results.
      // Cache the measurement so scrolling does not rescan the catalog.
      tallestOption = 0
      for (const option of panel.querySelectorAll('button')) {
        tallestOption = Math.max(tallestOption, option.offsetHeight)
      }
      place()
    }

    function reserveOption(above, below) {
      const option = panel.querySelector('button')
      if (!option) return
      // Include the list padding and borders around one complete option.
      const style = getComputedStyle(panel)
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      // The list padding scrolls away, but the border and the full button
      // (including its own padding) must fit together.
      const minimum = Math.max(option.offsetHeight + padding, tallestOption) +
        panel.offsetHeight - panel.clientHeight
      if (Math.max(above, below) >= minimum) return
      if (previousScroll === undefined) {
        area.scrollTop += above < below ? above + gap : -below - gap
        return
      }

      // Follow the scroll direction so small swipes can cross the center
      // instead of repeatedly snapping the field back to the same edge.
      const delta = area.scrollTop - previousScroll
      const useBelow = delta ? delta > 0 : below >= above
      area.scrollTop += useBelow ? Math.ceil(minimum - below) : -Math.ceil(minimum - above)
    }

    function place() {
      const anchor = panel.offsetParent
      if (!anchor) return
      const bounds = area.getBoundingClientRect()
      const left = bounds.left + area.clientLeft + 4
      const top = bounds.top + area.clientTop + 2
      const right = left + area.clientWidth - 8
      const bottom = top + area.clientHeight - 4
      let box = field.getBoundingClientRect()
      if (previousScroll === undefined || keepOptionVisible) {
        const scroll = area.scrollTop
        reserveOption(box.top - top - gap, bottom - box.bottom - gap)
        previousScroll = area.scrollTop
        if (previousScroll !== scroll) box = field.getBoundingClientRect()
      }
      const origin = anchor.getBoundingClientRect()
      const below = bottom - box.bottom - gap
      const above = box.top - top - gap
      panel.style.setProperty('--menu-width', Math.floor(right - left) + 'px')
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const flip = above > below && height > below
      const space = Math.floor(flip ? above : below)
      panel.style.setProperty('--menu-height', Math.max(0, space) + 'px')
      const x = Math.max(left, Math.min(box.left, right - panel.offsetWidth))
      const y = flip ? box.top - gap - panel.offsetHeight : box.bottom + gap
      panel.style.left = (x - origin.left) + 'px'
      panel.style.top = (y - origin.top) + 'px'
    }

    const update = reportProducts ? measureOptions : place
    update()
    const observer = new ResizeObserver(update)
    observer.observe(area)
    observer.observe(field)
    observer.observe(panel)
    const results = reportProducts ? new MutationObserver(measureOptions) : null
    results?.observe(panel, { childList: true })
    area.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      results?.disconnect()
      area.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [trigger, open])
  return menu
}
