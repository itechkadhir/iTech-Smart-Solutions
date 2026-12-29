import { useEffect } from 'react'
import { recordPageSize, ticketBatchSize } from '../../shared/recordOptions.mjs'
import { useBatchedList } from './usePages.js'

export default function useTicketList({ paused, ...options }) {
  const list = useBatchedList('/tickets/search', {
    ...options,
    params: { ...options.params, includeApproval: true },
    size: recordPageSize,
    batchSize: options.params.requestTypes ? recordPageSize : ticketBatchSize,
  })
  const { refresh } = list
  const waiting = options.enabled && !paused &&
    (list.refreshPending || list.rows?.some(row => row.customerApproval === 'waiting'))
  useEffect(() => {
    if (!waiting) return
    function update() {
      if (!document.hidden) refresh()
    }
    const timer = setInterval(update, 15000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [waiting, refresh])
  return list
}
