import { recordPageSize, ticketBatchSize } from '../../shared/recordOptions.mjs'
import { useBatchedList } from './usePages.js'

export default function useTicketList(options) {
  return useBatchedList('/tickets/search', {
    ...options,
    size: recordPageSize,
    batchSize: options.params.requestTypes ? recordPageSize : ticketBatchSize,
  })
}
