import { LayoutDashboard, Tickets } from 'lucide-react'

export default function Sidebar({ page, onClose, children }) {
  return (
    <div className="sidebar">
      <div className="brand">
        <img src="/mark.svg" alt="" width="36" height="36" />
        iTech
        {children}
      </div>

      <nav aria-label="Main">
        <a href="#dashboard" aria-current={page === 'dashboard' ? 'page' : undefined} onClick={onClose}>
          <LayoutDashboard size={20} aria-hidden="true" />
          Dashboard
        </a>
        <a
          href="#tickets"
          aria-current={page === 'dashboard' ? undefined : 'page'}
          onClick={onClose}
        >
          <Tickets size={20} aria-hidden="true" />
          Service Tickets
        </a>
      </nav>

      <svg className="waves" viewBox="0 0 260 250" aria-hidden="true">
        {Array.from({ length: 24 }, (_, index) => (
          <path
            key={index}
            d={`M-10 ${32 + index * 10} C100 ${195 + index * 4} 155 ${25 + index * 10} 270 ${160 + index * 6}`}
          />
        ))}
      </svg>
    </div>
  )
}

