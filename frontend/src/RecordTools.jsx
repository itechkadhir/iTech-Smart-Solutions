import { requestTypeLabel } from './tickets.js'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowUpDown, ChevronDown, LayoutGrid, List, ListFilter, X } from 'lucide-react'
import { modules } from '../../shared/recordOptions.mjs'
import './RecordTools.css'

// Keep New available to the API and dashboard while omitting it from Ticket history menus.
const ticketHistoryFilters = {
  ...modules.tickets.filters,
  statuses: modules.tickets.filters.statuses.filter((status) => status !== 'New'),
}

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

function ViewToggle({ view, change }) {
  return (
    <div className="view-toggle" role="group" aria-label="View">
      {['grid', 'list'].map((mode) => {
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

function SortBy({ sorts, value, onChange }) {
  return (
    <label className="record-sort" title={'Sort By · ' + sorts[value]}>
      <ArrowUpDown size={15} aria-hidden="true" />
      <b>{value ? sorts[value] : 'Sort By'}</b>
      <ChevronDown size={14} aria-hidden="true" />
      <select
        aria-label="Sort By"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {Object.entries(sorts).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}

const filterLabels = {
  statuses: 'Status',
  priorities: 'Priority',
  requestTypes: 'Request type',
  serviceTypes: 'Service type',
  approvals: 'Approval',
}

export function Filters({ groups, options, onChange }) {
  const id = useId()
  const button = useRef(null)
  const panel = useRef(null)
  const count = Object.keys(groups).reduce((n, key) => n + (options[key]?.length ?? 0), 0)

  useEffect(() => {
    const popup = panel.current
    function place() {
      if (!popup.matches(':popover-open')) return
      const box = button.current.getBoundingClientRect()
      const left = Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 12))
      const top =
        box.bottom + 6 + popup.offsetHeight < innerHeight
          ? box.bottom + 6
          : Math.max(8, box.top - popup.offsetHeight - 6)
      popup.style.left = left + 'px'
      popup.style.top = top + 'px'
    }
    function toggle() {
      const open = popup.matches(':popover-open')
      button.current?.setAttribute('aria-expanded', String(open))
      if (open) {
        place()
        window.addEventListener('resize', place)
        document.addEventListener('scroll', place, true)
      } else cleanup()
    }
    function cleanup() {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
    const observer = groups.requestTypes ? new ResizeObserver(place) : null
    observer?.observe(popup)
    popup.addEventListener('toggle', toggle)
    return () => {
      observer?.disconnect()
      popup.removeEventListener('toggle', toggle)
      cleanup()
    }
  }, [groups.requestTypes])

  function toggle(key, item) {
    const current = options[key] ?? []
    const selected = current.includes(item)
      ? current.filter((value) => value !== item)
      : [...current, item]
    onChange({ ...options, [key]: selected })
  }

  function clear() {
    const remaining = { ...options }
    for (const key of Object.keys(groups)) delete remaining[key]
    onChange(remaining)
  }

  return (
    <>
      <button
        ref={button}
        className="record-filter"
        type="button"
        popoverTarget={id}
        aria-controls={id}
        aria-expanded="false"
        data-active={Boolean(count)}
      >
        <ListFilter size={16} aria-hidden="true" />
        Filters{count ? ' (' + count + ')' : ''}
      </button>
      <div ref={panel} id={id} popover="auto" className="filter-popup">
        <div className="filter-title">
          <strong>Filters</strong>
          <button
            type="button"
            aria-label="Close filters"
            popoverTarget={id}
            popoverTargetAction="hide"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {Object.entries(groups).map(([key, items]) => (
          <fieldset key={key}>
            <legend>{filterLabels[key]}</legend>
            {items.map((item) => (
              <label key={item}>
                <input
                  type="checkbox"
                  checked={options[key]?.includes(item) ?? false}
                  onChange={() => toggle(key, item)}
                />
                {key === 'requestTypes' ? requestTypeLabel(item) : item}
              </label>
            ))}
          </fieldset>
        ))}
        <button type="button" disabled={!count} onClick={clear}>
          Reset filters
        </button>
      </div>
    </>
  )
}

export default function RecordTools({ module, options, onChange, layout, children }) {
  const { sorts } = modules[module]
  const filters =
    module === 'tickets' || module === 'activity' ? ticketHistoryFilters : modules[module].filters
  return (
    <div className="record-tools">
      {children}
      {filters && <Filters groups={filters} options={options} onChange={onChange} />}
      <SortBy
        sorts={sorts}
        value={options.sort ?? ''}
        onChange={(sort) => onChange({ ...options, sort })}
      />
      {layout && <ViewToggle {...layout} />}
    </div>
  )
}
