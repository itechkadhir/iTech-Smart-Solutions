import { useEffect, useRef, useState } from 'react'

const base = import.meta.env.VITE_API_BASE || '/api'

export async function request(path, options, onVersion) {
  const deadline = AbortSignal.timeout(28000)
  const signal = options?.signal
    ? (AbortSignal.any?.([options.signal, deadline]) ?? options.signal)
    : deadline
  const response = await fetch(base + path, { ...options, signal })
  if (response.ok && onVersion) onVersion(response.headers.get('X-Record-Version'))
  if (response.status === 204) return null
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Local API unavailable. Check the backend and try again.')
  }
  const result = await response.json()
  if (!response.ok) {
    throw Object.assign(new Error(result.error || 'Request failed.'), {
      status: response.status,
      code: result.code,
    })
  }
  return result
}

function reportPath(ticketId) {
  return `/tickets/${encodeURIComponent(ticketId)}/report`
}

export function writeHeaders(version) {
  const headers = { 'Content-Type': 'application/json' }
  if (version) headers['X-Record-Version'] = version
  return headers
}

export async function loadReportStamp(ticketId, version) {
  const { stamp } = await request(reportPath(ticketId) + '?view=stamp', {
    headers: writeHeaders(version),
  })
  if (!stamp?.startsWith('data:image/png;base64,')) throw new Error('The company stamp is unavailable.')
  return stamp
}

export async function loadServiceReport(ticket, signal, onVersion, onCorrection) {
  const headers = ticket.generation ? { 'X-Ticket-Generation': ticket.generation } : {}
  const path = reportPath(ticket.id) + (onCorrection ? '?view=signing' : '')
  const data = await request(path, { signal, headers }, onVersion)
  if (onCorrection && data && Object.hasOwn(data, 'report')) {
    onCorrection(data.correction)
    return data.report
  }
  return data
}

export function signServiceReport(ticketId, report, signature, reviewed, version) {
  return request(reportPath(ticketId), {
    method: 'PATCH',
    headers: writeHeaders(version),
    body: JSON.stringify({ report, signature, reviewed }),
  })
}

export function saveServiceReport(ticketId, report, version, onVersion) {
  return request(reportPath(ticketId), {
    method: 'PUT',
    headers: writeHeaders(version),
    body: JSON.stringify(report),
  }, onVersion)
}

export function saveCustomers(customers) {
  return request('/customers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customers }),
  })
}

export function editCustomer(serial, details, version) {
  return request(`/customers/${serial}`, {
    method: 'PUT',
    headers: writeHeaders(version),
    body: JSON.stringify(details),
  })
}

export function deleteCustomer(serial, version) {
  return request(`/customers/${serial}`, {
    method: 'DELETE',
    headers: writeHeaders(version),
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
  return async function save(method, id, data = {}, duplicate, version) {
    if (busy.current) return false
    busy.current = true
    try {
      const url = id == null ? '/tickets' : '/tickets/' + encodeURIComponent(id)
      const result = await request(url, {
        method,
        headers: writeHeaders(version),
        body: JSON.stringify(data),
      })
      onSaved()
      return method === 'PATCH' ? result : true
    } catch (err) {
      if (method === 'POST' && (!err.status || err.status >= 500)) {
        if (!data.agreement) {
          window.alert('Could not confirm creation. Check ticket history before trying again.')
          return false
        }
        // A response can be lost after COMMIT. Check the outcome without replaying the POST.
        const result = await request('/tickets/outcome', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agreement: data.agreement }),
          signal: AbortSignal.timeout(8000),
        }).catch(() => null)
        if (result?.ticketId) {
          onSaved()
          return true
        }
        if (!result) {
          window.alert('Could not confirm creation. Check ticket history before trying again.')
          return false
        }
      }
      if (err.code === 'duplicate' && duplicate) duplicate()
      else window.alert('Could not save changes. ' + err.message)
      return false
    } finally {
      busy.current = false
    }
  }
}
