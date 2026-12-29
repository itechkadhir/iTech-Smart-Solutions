import { useCallback, useEffect, useState } from 'react'
import { readOptions, request, useRead } from './useRecords.js'

// A page jump needs only the batch containing the destination, even after a tab switch.
export function useBatchedList(path, { params, size, batchSize = size, enabled, revision = 0, delay }) {
  const key = JSON.stringify([params, revision])
  const [position, setPosition] = useState({ key, page: 1 })
  const page = position.key === key ? position.page : 1
  if (position.key !== key) setPosition({ key, page })
  const offset = (page - 1) * size
  const batch = Math.floor(offset / batchSize) + 1
  const { data, error, retry, refresh } = useRead(path, {
    params: { ...params, batch }, enabled, revision, delay: batch === 1 ? delay : 0,
  })
  const total = data?.total ?? position.total ?? 0
  const start = offset % batchSize
  if (data && page > 1 && offset >= total) setPosition({ key, page: 1 })
  return {
    page, size, total, rows: data?.rows.slice(start, start + size),
    loading: !data && !error, error, retry, refresh,
    refreshPending: data?.refreshPending,
    goTo(number) { setPosition({ key, page: number, total }) },
  }
}

const initial = { records: [], total: 0, next: null, loading: true, error: '' }

// A changed search starts at the first page. Only append responses belonging
// to the active query, even when a previous request finishes after a new one.
export function usePages(path, { params, enabled = true, limit = 0 } = {}) {
  const body = JSON.stringify(params)
  const key = path + ':' + body
  const [result, setResult] = useState(initial)
  const [revision, setRevision] = useState(0)
  const page = result.key === key ? result : initial
  const more = page.next && limit > page.records.length
  const loading = page.loading || Boolean(more && !page.error)
  const payload = params && JSON.stringify({ ...params, before: page.next })

  useEffect(() => {
    if (!enabled) {
      setResult(initial)
      return
    }
    if (!loading) return
    const controller = new AbortController()
    const { signal } = controller
    const before = page.next
    const cursor = before ? '&before=' + encodeURIComponent(before) : ''
    const url = payload ? path : path + '?view=page' + cursor
    const timer = setTimeout(
      () => {
        request(url, readOptions(payload, signal))
          .then(({ rows, total, next, hasCustomers }) => {
            if (signal.aborted) return
            setResult((previous) => ({
              key,
              next,
              hasCustomers,
              records: before ? previous.records.concat(rows) : rows,
              total: total ?? previous.total,
              loading: false,
              error: '',
            }))
          })
          .catch((err) => {
            if (!signal.aborted)
              setResult((previous) => ({
                ...(before ? previous : initial),
                key,
                loading: false,
                error: err.message,
              }))
          })
      },
      payload && !before ? 110 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [path, payload, key, enabled, loading, page.next, revision])

  const loadMore = useCallback(() => {
    setResult((p) => ({ ...p, loading: true, error: '' }))
  }, [])

  return {
    ...page,
    loading: loading && !page.records.length,
    loadMore,
    retry() {
      setResult(initial)
      setRevision((value) => value + 1)
    },
  }
}

// Keep only the cursor for each visited page, never the previous records.
export function useRecordPage(path, { params, enabled = true, revision = 0, delay = 0 }) {
  const key = path + ':' + JSON.stringify(params)
  const first = { key, revision, number: 1 }
  const [position, setPosition] = useState(first)
  const reset = position.key !== key || position.revision !== revision
  const current = reset ? first : position
  if (reset) setPosition(first)

  const read = useRead(path, {
    enabled,
    revision,
    delay: current.number === 1 ? delay : 0,
    params: { ...params, paged: true, before: current.before },
  })
  const { data, error } = read
  const total = data?.total ?? current.total ?? 0
  const loading = !data && !error
  const previous = current.previous
  if (previous && data && !data.rows.length) setPosition(previous)

  return {
    ...read,
    total,
    loading,
    records: data?.rows ?? [],
    refresh() {
      setPosition(first)
      read.retry()
    },
    pagination: {
      number: current.number,
      loading,
      hasPrevious: Boolean(previous),
      hasNext: data?.next != null,
      previous() {
        if (!loading && previous) setPosition(previous)
      },
      next() {
        if (data?.next == null) return
        setPosition({
          key,
          revision,
          total,
          number: current.number + 1,
          before: data.next,
          previous: current,
        })
      },
    },
  }
}
