import { useState } from 'react'
import { useRead } from './useRecords.js'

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
