import { bindGrip } from '../grip.mjs'

export const node = (tag, text) => {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  return e
}
export const append = (p, ...xs) => {
  p.append(...xs.filter(Boolean))
  return p
}
export const cls = (t, c, text) => {
  const e = node(t, text)
  e.className = c
  return e
}
export const button = (text, click, label) => {
  const e = node('button', text)
  e.type = 'button'
  if (label) e.setAttribute('aria-label', label)
  if (click) e.addEventListener('click', click)
  return e
}
export const field = (tag, type, value) => {
  const e = node(tag)
  if (type) e.type = type
  if (value !== undefined) e.value = value
  return e
}
export function label(text, field) {
  return append(node('label'), node('span', text), field)
}
export function select(values, value) {
  const e = node('select')
  for (const [k, v] of values) {
    const o = node('option', v)
    o.value = k
    e.append(o)
  }
  e.value = value
  return e
}
export function grip(root, name, getTargets, onDrop, onKey) {
  const g = button('⠿', null, name + '; use arrow keys to move')
  g.className = 'grip'
  g.title = 'Press and hold on touch, or use arrow keys'
  bindGrip(g, root, getTargets, onDrop, onKey)
  return g
}
