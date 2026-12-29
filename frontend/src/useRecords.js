import { useCallback, useEffect, useRef, useState } from 'react'

const base = '/api'

export async function request(path, options) {
  const response = await fetch(base + path, options)
  if (response.status === 204) return null
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Local API unavailable. Check the backend and try again.')
  }
  const result = await response.json()
  if (!response.ok) {
    throw Object.assign(new Error(result.error || 'Request failed.'), {
      status: response.status,
    })
  }
  return result
}

export function reportEditorPath(ticketId) {
  return `/tickets/${encodeURIComponent(ticketId)}/report?editor=1`
}

export function loadServiceReport(ticketId, signal) {
  return request(reportEditorPath(ticketId), { signal })
}

export function saveServiceReport(ticketId, change) {
  return request(reportEditorPath(ticketId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  })
}

export function saveCustomers(customers, rowNumbers) {
  return request('/customers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customers, rowNumbers }),
  })
}

export function editCustomer({ serial, editVersion }, details) {
  return request(`/customers/${serial}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Record-Version': editVersion },
    body: JSON.stringify(details),
  })
}

export function deleteCustomer({ serial, editVersion }, confirmation) {
  return request(`/customers/${serial}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'X-Record-Version': editVersion },
    body: JSON.stringify(confirmation),
  })
}

export function setCustomerHidden(serial, hiddenFromHistory) {
  return request(`/customers/${serial}/history`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hiddenFromHistory }),
  })
}

// Send search text in a JSON body so it stays out of URLs.
export function readOptions(body, signal) {
  return body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal,
      }
    : { signal }
}

export function useRead(path, { enabled = true, params, revision = 0, delay = 0 } = {}) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const refresh = useCallback(() => setAttempt(value => value + 1), [])
  const body = JSON.stringify(params)
  const key = JSON.stringify([path, body, revision])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const data = await request(path, readOptions(body, signal))
        if (!signal.aborted) setResult({ key, data })
      } catch (err) {
        if (!signal.aborted) setResult({ key, error: err.message })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [path, body, key, enabled, revision, attempt, delay])

  return {
    ...(result?.key === key ? result : {}),
    refresh,
    retry() {
      setResult(null)
      refresh()
    },
  }
}

export function useTicketSave(onSaved) {
  const busy = useRef(false)
  return async function save(method, id, data = {}, duplicate) {
    if (busy.current) return false
    busy.current = true
    try {
      const registering = method === 'POST' && data.registration
      const url = registering ? '/amc-registrations' : id == null ? '/tickets' : '/tickets/' + encodeURIComponent(id)
      const { editVersion, ...payload } = data
      const result = await request(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(editVersion && { 'X-Record-Version': editVersion }),
        },
        body: JSON.stringify(payload),
      })
      onSaved()
      return method === 'PATCH' || registering ? result : true
    } catch (err) {
      if (method === 'DELETE') throw err
      if (err.status === 409 && duplicate && /number is already in use/i.test(err.message)) duplicate()
      else window.alert('Could not save changes. ' + err.message)
      return false
    } finally {
      busy.current = false
    }
  }
}
