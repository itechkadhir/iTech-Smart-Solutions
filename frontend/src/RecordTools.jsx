import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowDownAZ, ArrowDownZA, ArrowUpDown, Building2, CalendarArrowDown, CalendarArrowUp,
  Check, ChevronDown, CircleDot, ClockArrowDown, ClockArrowUp, Flag, LayoutGrid, List,
  RotateCcw, SlidersHorizontal, UserRound, Users, X,
} from 'lucide-react'
import { modules } from '../../shared/recordOptions.mjs'
import './RecordTools.css'

export function useView(module, fallback = 'list') {
  const key = 'itech-view-' + module
  const [view, setView] = useState(() => {
    try {
      const stored = localStorage.getItem(key)
      if (stored === 'grid' || stored === 'list') return stored
    } catch {
      // Browser storage may be disabled.
    }
    return fallback
  })
  function change(next) {
    setView(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      // The current page still supports switching views.
    }
  }
  return { view, change }
}

export function ViewToggle({ view, change, listFirst }) {
  return (
    <div className="view-toggle" role="group" aria-label="View">
      {(listFirst ? ['list', 'grid'] : ['grid', 'list']).map((mode) => {
        const Icon = mode === 'grid' ? LayoutGrid : List
        const label = mode === 'grid' ? 'Grid view' : 'List view'
        return (
          <button
            key={mode}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={view === mode}
            onClick={() => change(mode)}
          >
            <Icon size={17} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}

const sortIcons = {
  dateAsc: CalendarArrowUp, latest: ClockArrowDown, oldest: ClockArrowUp,
  serialAsc: CalendarArrowUp, priority: Flag, status: CircleDot,
  az: ArrowDownAZ, za: ArrowDownZA, 'Name A–Z': ArrowDownAZ, 'Name Z–A': ArrowDownZA,
  Company: Building2, Individual: UserRound,
}

function MenuHeader({ title, id }) {
  return (
    <div className="menu-heading">
      <strong>{title}</strong>
      <button type="button" aria-label={title === 'Sort by' ? 'Close sort menu' : 'Close ' + title.toLowerCase()}
        popoverTarget={id} popoverTargetAction="hide">
        <X size={17} aria-hidden="true" />
      </button>
    </div>
  )
}

function ChoiceMenu({ title, ariaLabel, choices, value, onChange, defaultValue, filter = false }) {
  const { id, button, panel } = useRecordMenu()
  const select = useRef(null)
  const TriggerIcon = filter ? SlidersHorizontal : ArrowUpDown
  const entries = Object.entries(choices)
  const split = entries.findIndex(([key]) => ['priority', 'status', 'az'].includes(key))
  const groups = split > 0 ? [entries.slice(0, split), entries.slice(split)] : [entries]
  const caption = value === defaultValue ? title : choices[value]

  function open(event) {
    if (event.key === 'Enter' || event.key === ' ' || (event.altKey && event.key === 'ArrowDown')) {
      event.preventDefault()
      button.current.click()
      panel.current.querySelector('[aria-pressed="true"]')?.focus()
    }
  }

  function navigate(event) {
    const items = Array.from(panel.current.querySelectorAll('[aria-pressed]'))
    const index = items.indexOf(event.target)
    const next = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index + items.length - 1) % items.length,
      Home: 0, End: items.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    items[next].focus()
  }

  function choose(key) {
    panel.current.hidePopover()
    select.current.focus({ preventScroll: true })
    if (key !== value) onChange(key)
  }

  return (
    <>
      <div className={'record-sort ' + (filter ? 'type-filter' : 'sort-by')}
        title={filter ? ariaLabel : 'Sort By · ' + choices[value]}>
        <TriggerIcon size={filter ? 16 : 15} aria-hidden="true" />
        <b>{caption}</b>
        <ChevronDown size={14} aria-hidden="true" />
        {/* Keep native arrow-key selection, typeahead and assistive technology support. */}
        <select ref={select} aria-label={ariaLabel} value={value} onKeyDown={open}
          onChange={event => onChange(event.target.value)}>
          {entries.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button ref={button} type="button" className="choice-trigger" tabIndex={-1}
          aria-label={filter ? 'Customer type options' : 'Sorting options'} popoverTarget={id} />
      </div>
      <div ref={panel} id={id} popover="auto" className="record-menu choice-popup"
        onKeyDown={navigate}>
        <MenuHeader title={title} id={id} />
        {groups.map(group => (
          <div className="menu-section" key={group[0][0]}>
            {group.map(([key, label]) => {
              const Icon = sortIcons[key] ?? (filter ? Users : label === 'Manual order' ? List : CalendarArrowDown)
              return (
                <button key={key} type="button" aria-pressed={value === key}
                  onClick={() => choose(key)}>
                  <Icon size={16} aria-hidden="true" />
                  {label}
                  {value === key && <Check size={17} aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}

export function SortBy({ sorts, value, onChange, defaultValue = '', ariaLabel = 'Sort By' }) {
  return <ChoiceMenu title="Sort by" ariaLabel={ariaLabel} choices={sorts} value={value}
    onChange={onChange} defaultValue={defaultValue} />
}

export function CustomerTypeFilter({ value, onChange }) {
  return <ChoiceMenu title="Customer type" ariaLabel="Filter by customer type" filter
    choices={{ '': 'All types', Company: 'Company', Individual: 'Individual' }}
    value={value} onChange={onChange} />
}

export function useRecordMenu() {
  const id = useId()
  const button = useRef(null)
  const panel = useRef(null)

  useEffect(() => {
    const popup = panel.current
    const trigger = button.current
    const root = trigger.getRootNode()
    const dialog = trigger.closest('dialog')
    const observer = new ResizeObserver(place)
    function place() {
      if (!popup.matches(':popover-open')) return
      const box = trigger.getBoundingClientRect()
      const edge = 8
      const gap = 9
      // Top-layer popovers ignore dialog clipping. Stay inside its scrollbars.
      const bounds = dialog?.getBoundingClientRect()
      const start = bounds ? bounds.left + dialog.clientLeft : 0
      const top = bounds ? bounds.top + dialog.clientTop : 0
      const width = dialog?.clientWidth ?? document.documentElement.clientWidth
      const bottom = top + (dialog?.clientHeight ?? innerHeight)
      if (dialog) popup.style.maxWidth = (width - 24) + 'px'
      const rightLimit = start + width - popup.offsetWidth - 12
      const left = Math.max(start + 12, Math.min(box.left, rightLimit))
      const below = Math.max(top + edge, box.bottom + gap)
      const above = Math.min(bottom - edge, box.top - gap)
      const spaceBelow = bottom - edge - below
      const spaceAbove = above - top - edge
      // Measure the full content even when a previous placement limited its height.
      const height = popup.scrollHeight + popup.offsetHeight - popup.clientHeight
      const flip = height > spaceBelow && spaceAbove > spaceBelow
      popup.style.maxHeight = Math.floor(flip ? spaceAbove : spaceBelow) + 'px'
      popup.style.left = left + 'px'
      popup.style.top = flip ? 'auto' : below + 'px'
      popup.style.bottom = flip ? innerHeight - above + 'px' : 'auto'
    }
    function toggle() {
      const open = popup.matches(':popover-open')
      button.current?.setAttribute('aria-expanded', String(open))
      if (open) {
        place()
        observer.observe(trigger)
        if (dialog) observer.observe(dialog)
        observer.observe(document.documentElement)
        window.addEventListener('resize', place)
        document.addEventListener('scroll', place, true)
        if (root !== document) root.addEventListener('scroll', place, true)
      } else cleanup()
    }
    function cleanup() {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
      if (root !== document) root.removeEventListener('scroll', place, true)
    }
    function beforeOpen(event) {
      // Measure once the popover is visible, before the first paint.
      if (event.newState === 'open') requestAnimationFrame(place)
    }
    if (dialog) popup.addEventListener('beforetoggle', beforeOpen)
    popup.addEventListener('toggle', toggle)
    return () => {
      popup.removeEventListener('beforetoggle', beforeOpen)
      popup.removeEventListener('toggle', toggle)
      cleanup()
    }
  }, [])

  return { id, panel, button }
}

const filterLabels = { statuses: 'Status', priorities: 'Priority', approvals: 'Customer approval' }

export function Filters({ groups, options, onChange }) {
  const { id, panel, button } = useRecordMenu()
  const count = Object.keys(groups).reduce((n, key) => n + (options[key]?.length ?? 0), 0)

  function toggle(key, item) {
    const current = options[key] ?? []
    const selected = current.includes(item)
      ? current.filter((value) => value !== item)
      : [...current, item]
    onChange({ ...options, [key]: selected })
  }

  return (
    <>
      <button ref={button} className="record-filter" type="button" popoverTarget={id}
        aria-controls={id} aria-expanded="false" data-active={Boolean(count)}>
        <SlidersHorizontal size={16} aria-hidden="true" />
        Filters
        {count > 0 && <span className="filter-count">{count}</span>}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div ref={panel} id={id} popover="auto" className="record-menu filter-popup">
        <MenuHeader title="Filters" id={id} />
        {Object.entries(groups).map(([key, items]) => (
          <div className="menu-section" key={key} role="group" aria-labelledby={id + key}>
            <strong id={id + key}>{filterLabels[key]}</strong>
            {items.map(item => (
              <label key={item}>
                <input type="checkbox" checked={options[key]?.includes(item) ?? false}
                  onChange={() => toggle(key, item)} />
                <span aria-hidden="true"><Check size={13} /></span>
                {item}
              </label>
            ))}
          </div>
        ))}
        <div className="menu-footer">
          <button type="button" disabled={!count} onClick={() => onChange({ sort: options.sort })}>
            <RotateCcw size={15} aria-hidden="true" />
            Reset filters
          </button>
        </div>
      </div>
    </>
  )
}

export default function RecordTools({ module, options, onChange, layout, children, register = false, defaultLabel }) {
  const { sorts, filters } = modules[module]
  return (
    <div className="record-tools">
      {children}
      {filters && <Filters groups={filters} options={options} onChange={onChange} />}
      <SortBy
        sorts={defaultLabel ? { ...sorts, '': defaultLabel } : sorts}
        value={options.sort ?? ''}
        onChange={(sort) => onChange({ ...options, sort })}
      />
      {layout && <ViewToggle {...layout} listFirst={register || module === 'tasks'} />}
    </div>
  )
}
