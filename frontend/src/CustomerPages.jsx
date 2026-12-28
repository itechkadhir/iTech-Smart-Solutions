import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { pageSize } from './useCustomerRegister.js'

export default function CustomerPages({
  directory, chevrons = false, prefix = '', size = pageSize, item = 'customer', label = 'Customer history pages',
}) {
  const { page, total, goTo, loading } = directory
  if (!total) return null
  const Previous = chevrons ? ChevronLeft : ArrowLeft
  const Next = chevrons ? ChevronRight : ArrowRight
  const last = Math.ceil(total / size)
  const start = (page - 1) * size
  const center = Math.max(2, Math.min(page, last - 1))
  const numbers = [...new Set([1, center - 1, center, center + 1, last])].filter(n => n <= last)
  return (
    <div className="customer-pages" role="navigation" aria-label={label}>
      <span role="status">{prefix}{start + 1}–{Math.min(start + size, total)} of {total} {item}{total === 1 ? '' : 's'}</span>
      <div>
        <button aria-label="Previous" disabled={loading || page === 1} onClick={() => goTo(page - 1)}>
          <Previous size={20} />
        </button>
        {numbers.map((number, index) => (
          <span key={number}>
            {number - numbers[index - 1] > 1 && <span aria-hidden="true">…</span>}
            <button
              aria-current={page === number ? 'page' : undefined}
              aria-label={'Page ' + number}
              disabled={loading}
              onClick={() => goTo(number)}
            >
              {number}
            </button>
          </span>
        ))}
        <button aria-label="Next" disabled={loading || page === last} onClick={() => goTo(page + 1)}>
          <Next size={20} />
        </button>
      </div>
    </div>
  )
}
