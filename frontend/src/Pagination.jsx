import { ChevronLeft, ChevronRight } from 'lucide-react'
import './Pagination.css'

export default function Pagination({ label, pagination }) {
  const { number, loading, hasPrevious, hasNext, previous, next } = pagination
  if (!hasPrevious && !hasNext) return null

  return (
    <div className="record-pages" role="navigation" aria-label={label} aria-busy={loading}>
      <button
        type="button"
        className="secondary"
        disabled={!hasPrevious}
        aria-disabled={loading || !hasPrevious}
        onClick={previous}
      >
        <ChevronLeft size={16} aria-hidden="true" />
        Previous
      </button>
      <span role="status">Page {number}</span>
      <button
        type="button"
        className="secondary"
        disabled={!hasNext && !loading}
        aria-disabled={loading || !hasNext}
        onClick={next}
      >
        Next
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  )
}
