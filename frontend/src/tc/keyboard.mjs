// Board refreshes can replace the opener while a modal is still open.
// Restore by stable ID, never by position or a potentially duplicated title.
export function restoreBoardFocus(root, opener) {
  if (!opener || !root.host.isConnected || root.querySelector('dialog[open]')) return
  const key = opener.dataset.focusKey
  const target = opener.isConnected ? opener
    : key && root.querySelector('[data-focus-key="' + CSS.escape(key) + '"]')
  const completed = opener.matches('input[type=checkbox]:checked') && root.querySelector('details > summary')
  const fallback = completed || root.querySelector('[role=tab][aria-selected=true], .month')
  if (target && !target.disabled && target.getClientRects().length) target.focus()
  else fallback?.focus()
}

export function showBoardDialog(root, dialog, name) {
  const opener = root.activeElement
  dialog.setAttribute('aria-label', name)
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.defaultPrevented) return
    const controls = [...dialog.querySelectorAll('button, input, textarea, select, summary')]
      .filter(control => !control.disabled && control.tabIndex >= 0 && control.getClientRects().length)
    const first = controls[0]
    const last = controls.at(-1)
    if (first && event.target === (event.shiftKey ? first : last)) {
      event.preventDefault()
      const destination = event.shiftKey ? last : first
      destination.focus()
    }
  })
  dialog.addEventListener('close', () => {
    dialog.remove()
    // Native dialogs normally restore focus. Don't interrupt a follow-up
    // editor or a user who has already moved to another control.
    if (!root.activeElement && document.activeElement === document.body) {
      restoreBoardFocus(root, opener)
    }
  }, { once: true })
  root.append(dialog)
  dialog.showModal()
}

export function setupListTabs(strip, tablist, panel) {
  const tabs = [...strip.querySelectorAll('[role=tab]')]
  panel.id = 'task-list-panel'
  panel.setAttribute('role', 'tabpanel')
  tabs.forEach((tab, index) => {
    const selected = tab.getAttribute('aria-selected') === 'true'
    tab.id = 'task-tab-' + index
    tab.tabIndex = selected ? 0 : -1
    tab.setAttribute('aria-controls', panel.id)
    if (selected) panel.setAttribute('aria-labelledby', tab.id)
  })
  // The visual strip interleaves tabs and reorder buttons. Only the tabs
  // belong to the tablist in the accessibility tree.
  if (tabs.length > 1) tablist.setAttribute('aria-owns', tabs.slice(1).map(tab => tab.id).join(' '))
  strip.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target)
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    tabs[next].click()
  })
}

export function setupSearch(input, results) {
  results.id = 'task-search-results'
  results.setAttribute('aria-live', 'polite')
  input.setAttribute('aria-controls', results.id)
  function navigate(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    if (event.key === 'Escape' && input.value) {
      event.preventDefault()
      input.value = ''
      input.dispatchEvent(new Event('input'))
      input.focus()
      return
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    const buttons = [...results.querySelectorAll('button')]
    if (!buttons.length) return
    event.preventDefault()
    const index = buttons.indexOf(event.target)
    const next = event.key === 'ArrowDown' ? buttons[index + 1]
      : index === -1 ? buttons.at(-1) : buttons[index - 1]
    const destination = next ?? input
    destination.focus()
  }
  input.addEventListener('keydown', navigate)
  results.addEventListener('keydown', navigate)
}
