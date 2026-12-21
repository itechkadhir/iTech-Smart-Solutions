import { BookUser, CalendarDays, LayoutDashboard, ListChecks, Tickets } from 'lucide-react'

export default function Sidebar({ page, onNavigate, showTasks = false, children }) {
  return (
    <div className="sidebar">
      <div className="brand">
        <img src="/mark.svg" alt="" width="36" height="36" />
        iTech
        {children}
      </div>

      <nav aria-label="Main">
        <a href="#dashboard" aria-current={page === 'dashboard' ? 'page' : undefined} onClick={onNavigate}>
          <LayoutDashboard size={20} aria-hidden="true" />
          Dashboard
        </a>
        <a
          href="#customer-register"
          aria-current={page === 'customer-register' ? 'page' : undefined}
          onClick={onNavigate}
        >
          <BookUser size={20} aria-hidden="true" />
          Add Customer
        </a>
        <a
          href="#tickets"
          aria-current={['tickets', 'new-ticket'].includes(page) ? 'page' : undefined}
          onClick={onNavigate}
        >
          <Tickets size={20} aria-hidden="true" />
          New Ticket
        </a>
        {showTasks && (
          <>
            <a
              href="#tasks"
              aria-current={page.split('/')[0] === 'tasks' ? 'page' : undefined}
              onClick={onNavigate}
            >
              <ListChecks size={20} aria-hidden="true" />
              Tasks
            </a>
            <a
              href="#calendar"
              aria-current={page === 'calendar' ? 'page' : undefined}
              onClick={onNavigate}
            >
              <CalendarDays size={20} aria-hidden="true" />
              Calendar
            </a>
          </>
        )}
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

