import { useEffect, useRef, useState } from 'react'

const base = import.meta.env.VITE_API_BASE || '/api'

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

function reportPath(ticketId) {
  return `/tickets/${encodeURIComponent(ticketId)}/report`
}

export function loadServiceReport(ticketId, signal) {
  return request(reportPath(ticketId), { signal })
}

export function saveReportRating(ticketId, report, rating) {
  return request(reportPath(ticketId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report, rating }),
  })
}

export function saveServiceReport(ticketId, report) {
  return request(reportPath(ticketId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  })
}

export function saveCustomers(customers) {
  return request('/customers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customers }),
  })
}

export function editCustomer(serial, details) {
  return request(`/customers/${serial}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function deleteCustomer(serial) {
  return request(`/customers/${serial}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deleteHistory: true }),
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
  const body = JSON.stringify(params)
  const key = path + ':' + body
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
    retry() {
      setResult(null)
      setAttempt((value) => value + 1)
    },
  }
}

export function useTicketSave(onSaved) {
  const busy = useRef(false)
  return async function save(method, id, data = {}, duplicate) {
    if (busy.current) return false
    busy.current = true
    try {
      const url = id == null ? '/tickets' : '/tickets/' + encodeURIComponent(id)
      await request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      onSaved()
      return true
    } catch (err) {
      if (err.status === 409 && duplicate) duplicate()
      else window.alert('Could not save changes. ' + err.message)
      return false
    } finally {
      busy.current = false
    }
  }
}
