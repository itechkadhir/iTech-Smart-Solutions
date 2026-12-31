import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import RecordTools, { useView, ViewToggle } from '../RecordTools.jsx'
import toolStyles from '../RecordTools.css?inline'
import { adapterFor, availability, reconnecting } from './adapter.js'

// A connectivity change must reach the current board without remounting its
// editor. Each confirmed session owns a separate write gate.
class Connection extends EventTarget {
  paused = false

  pause(value) {
    if (this.paused === value) return
    this.paused = value
    this.dispatchEvent(new Event('change'))
  }
}

export function useFeature(active) {
  // Undefined while checking access, null when the host falls back to tickets.
  const [policy, setPolicy] = useState()
  const session = useRef(null)
  const [suspended, setSuspended] = useState(document.hidden)
  const revoke = useCallback(() => {
    session.current?.connection.pause(true)
    session.current = null
    setPolicy(null)
  }, [])
  useEffect(() => {
    const interval = active ? 15000 : 60000
    let alive = true,
      version = 0,
      timer
    async function check(resume = false) {
      clearTimeout(timer)
      if (document.hidden) return
      const request = ++version
      const old = session.current
      try {
        const next = await availability(resume)
        if (alive && request === version) {
          timer = setTimeout(check, interval)
          // A concurrent API denial takes precedence over an earlier availability check.
          if (old !== session.current) return
          if (
            old?.binding === next.binding &&
            old.csrf === next.csrf &&
            old.zone === next.zone &&
            old.r2 === next.r2 &&
            old.canWrite === next.canWrite
          ) {
            old.connection.pause(false)
          } else {
            old?.connection.pause(true)
            session.current = { ...next, connection: new Connection() }
            setPolicy(session.current)
          }
          setSuspended(false)
        }
      } catch (error) {
        if (alive && request === version) {
          if (error?.code === 'transient' && session.current) {
            session.current.connection.pause(true)
            // A board hidden on tab switch stays hidden until access is confirmed.
            timer = setTimeout(check, 5000)
            return
          }
          revoke()
          setSuspended(false)
          if (error?.status !== 404) timer = setTimeout(check, interval)
        }
      }
    }
    function visibilityChanged() {
      if (document.hidden) {
        clearTimeout(timer)
        version++
        setSuspended(true)
      } else {
        check(true)
      }
    }
    const focus = () => check()
    check()
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('focus', focus)
    return () => {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('focus', focus)
    }
  }, [revoke, active])
  return { policy, revoke, suspended }
}

export function featureRoute(page) {
  return /^(tasks|calendar|tasks\/[a-zA-Z0-9_-]{1,80})$/.test(page)
}

function BoardTools({ slot }) {
  const layout = useView(slot.tab, slot.tab === 'calendar' ? 'grid' : 'list')
  const [options, setOptions] = useState({})
  useEffect(() => slot.update(options, layout.view), [slot, options, layout.view])
  return createPortal(
    <>
      <style>{toolStyles}</style>
      <RecordTools
        module={slot.tab}
        layout={slot.viewSlot ? null : layout}
        options={options}
        onChange={setOptions}
      />
      {slot.viewSlot && createPortal(
        <div className="record-tools"><ViewToggle {...layout} listFirst /></div>,
        slot.viewSlot,
      )}
    </>,
    slot.element,
  )
}

export function Feature({ page, policy, revoke, suspended }) {
  const [slot, setSlot] = useState(null)
  const container = useRef(null)
  const calendarJump = useRef(null)
  const [tab, id] = page.split('/')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const target = container.current
    // Consume the authorized result once, only for the immediately requested route.
    // Refreshes, history navigation and policy changes always require a new read.
    const jump = calendarJump.current
    calendarJump.current = null
    const controller = new AbortController()
    const { signal } = controller
    let instance
    async function start() {
      const { mountTasksCalendar } = await import('./index.mjs')
      if (signal.aborted) return
      instance = await mountTasksCalendar(target, {
        enabled: policy.enabled,
        canWrite: policy.canWrite === true,
        initialTab: tab,
        r2: policy.r2 === true,
        onTools: (tools) => {
          if (!signal.aborted) setSlot({ ...tools, page })
        },
        initialTaskId: id,
        initialBoard: jump?.page === page && jump.policy === policy ? jump.board : null,
        timeZone: policy.zone,
        onTab: (next, board) => {
          if (signal.aborted || next === tab) return
          calendarJump.current = board ? { page: next, policy, board } : null
          window.location.hash = next
        },
        adapter: adapterFor(policy, revoke, signal),
      })
      if (signal.aborted) {
        instance.destroy()
        return
      }
      const connectionChanged = () => {
        instance.setConnectionMessage(policy.connection.paused ? reconnecting : '')
      }
      policy.connection.addEventListener('change', connectionChanged, { signal })
      if (policy.connection.paused) connectionChanged()
    }
    setFailed(false)
    start().catch(() => {
      if (!signal.aborted) setFailed(true)
    })
    return () => {
      controller.abort()
      instance?.destroy()
      target.shadowRoot?.replaceChildren()
    }
  }, [page, tab, id, policy, revoke])
  return (
    <>
      {slot?.page === page && <BoardTools key={page} slot={slot} />}
      {failed && <p role="alert">Tasks and Calendar are unavailable.</p>}
      <div
        ref={container}
        hidden={failed}
        style={suspended ? { visibility: 'hidden' } : undefined}
        data-tc=""
      />
    </>
  )
}
