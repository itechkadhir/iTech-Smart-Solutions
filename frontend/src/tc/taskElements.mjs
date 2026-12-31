const paths = {
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
  refresh: 'M21 12a9 9 0 1 1-2.6-6.4L21 8m0-6v6h-6',
  jump: 'M5 19 19 5M6 5h13v13',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5m0-9v.3',
  bell: 'M6 10a6 6 0 0 1 12 0c0 5 3 6 3 7H3c0-1 3-2 3-7M10 20a2.5 2.5 0 0 0 4 0',
  mute: 'M3 3l18 18M6 8v2c0 5-3 6-3 7h13M9 5a6 6 0 0 1 9 5v3M10 20a2.5 2.5 0 0 0 4 0',
  repeat: 'm15 2 4 4-4 4M4 12V9a3 3 0 0 1 3-3h12M9 22l-4-4 4-4m11-2v3a3 3 0 0 1-3 3H5',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  listPlus: 'M4 5h16M4 12h9M4 19h6M18 14v8m-4-4h8',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  star: 'm12 2 3 6.5 7 .9-5.1 5 1.3 7-6.2-3.3-6.2 3.3 1.3-7-5.1-5 7-.9z',
  more: 'M5 12h.2M12 12h.2M19 12h.2',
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
