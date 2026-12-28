const paths = {
  plus: 'M5 12h14M12 5v14',
  history: 'M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4 0v5l3 2',
  chevron: 'M6 9l6 6 6-6',
  add: 'M15 4h3a2 2 0 0 1 2 2v5M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6M9 2h6v4H9zM14 17h8m-4-4v8',
  edit: 'M15 5l4 4M4 16 17 3a2.83 2.83 0 0 1 4 4L8 20l-5 1z',
  close: 'M6 6l12 12M18 6 6 18',
  details: 'M15 4h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3M9 2h6v4H9zM8 11h.1M12 11h4M8 16h.1M12 16h4',
  notes: 'M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15 21v-6h6M8 8h8M8 12h4',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 3v4m8-4v4M3 10h18M8 14h.1M12 14h.1M16 14h.1M8 17h.1M12 17h.1',
  check: 'M5 12l4 4L19 6',
}

export function icon(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('fill', 'none')
  svg.append(path)
  return svg
}

export function element(tag, className, ...children) {
  const item = document.createElement(tag)
  item.className = className
  item.append(...children)
  return item
}
