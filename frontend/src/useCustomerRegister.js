import { useState } from 'react'
import { customerRegisterBatchSize, recordPageSize as pageSize } from '../../shared/recordOptions.mjs'
import { useBatchedList } from './usePages.js'

export { pageSize }

export default function useCustomerRegister(term, options) {
  const [revision, setRevision] = useState(0)
  const list = useBatchedList('/customers/search', {
    params: { history: true, register: true, ...options, term },
    size: pageSize,
    batchSize: customerRegisterBatchSize,
    delay: term ? 110 : 0,
    revision,
  })
  return {
    ...list,
    records: list.rows ?? [],
    refresh() { setRevision(value => value + 1) },
  }
}
