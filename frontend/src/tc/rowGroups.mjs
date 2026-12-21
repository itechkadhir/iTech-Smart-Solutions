// Preserve native controls and variable heights. Leave small lists untouched.
export function appendRowGroups(parent, tasks, create, release, focusId) {
  if (tasks.length <= 100 || !window.IntersectionObserver) {
    parent.append(...tasks.map(create))
    return () => {}
  }
  const groups = new Map()
  function show(element) {
    if (element.childElementCount) return
    element.removeAttribute('tabindex')
    element.style.height = ''
    element.append(...groups.get(element).map(create))
  }
  function hide(element) {
    if (!element.childElementCount || element.matches(':focus-within')) return
    const height = element.offsetHeight
    if (height) element.style.height = height + 'px'
    for (const task of groups.get(element)) release(task.id)
    element.replaceChildren()
    element.tabIndex = 0
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!target.isConnected) continue
        if (isIntersecting) show(target)
        else hide(target)
      }
    },
    { rootMargin: '800px 0px' },
  )
  const size = 24
  for (let i = 0; i < tasks.length; i += size) {
    const block = document.createElement('div')
    block.className = 'task-chunk'
    const chunk = tasks.slice(i, i + size)
    groups.set(block, chunk)
    block.style.height = chunk.length * 50 + 'px'
    block.tabIndex = 0
    block.addEventListener('focus', (event) => {
      const from = event.relatedTarget
      const reverse =
        from && block.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING
      show(block)
      const controls = block.querySelectorAll(
        'input:enabled, button:enabled, select:enabled',
      )
      controls[reverse ? controls.length - 1 : 0]?.focus()
    })
    if (i === 0 || chunk.some((t) => t.id === focusId)) show(block)
    parent.append(block)
    observer.observe(block)
  }
  return () => observer.disconnect()
}
