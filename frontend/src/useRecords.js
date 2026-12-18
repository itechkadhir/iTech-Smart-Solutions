import { useEffect, useRef, useState } from 'react'

const base = import.meta.env.VITE_API_BASE || '/api'

async function request(path, options) {
  const response = await fetch(base + path, options)
  if (response.status === 204) return null
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Local API unavailable. Check the backend and try again.')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Request failed.')
  return result
}

function reportPath(ticketId) {
  return `/tickets/${encodeURIComponent(ticketId)}/report`
}

export function loadServiceReport(ticketId, signal) {
  return request(reportPath(ticketId), { signal })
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
    body: '{}',
  })
}

export function setCustomerHidden(serial, hiddenFromHistory) {
  return request(`/customers/${serial}/history`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hiddenFromHistory }),
  })
}

export function useRecords(path) {
  const [records, setRecords] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const busy = useRef(false)

  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    request(path, { signal: controller.signal })
      .then(rows => {
        if (controller.signal.aborted) return
        setRecords(path === '/tickets' ? rows.map(row => ({ ...row, date: new Date(row.date) })) : rows)
        setError('')
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [path, loading])

  async function save(method, id, data = {}) {
    if (busy.current) return false
    busy.current = true
    try {
      const url = id == null ? path : path + '/' + encodeURIComponent(id)
      const result = await request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (result?.date) result.date = new Date(result.date)
      setRecords(current => {
        const matches = row => row.id === id
        if (method === 'DELETE') return current.filter(row => !matches(row))
        if (method === 'POST') return [result, ...current]
        return current.map(row => matches(row) ? { ...row, ...result } : row)
      })
      return true
    } catch (err) {
      window.alert('Could not save changes. ' + err.message)
      return false
    } finally {
      busy.current = false
    }
  }

  return { records, save, loading, error, retry: () => setLoading(true) }
}
