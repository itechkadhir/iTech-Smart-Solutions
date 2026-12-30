import { BookUser, CalendarDays, ClipboardCheck, FileText, LayoutDashboard, ListChecks, Package, Tickets } from 'lucide-react'
import logo from './assets/itech-smart.png'
import LayoutGrip, { useLayoutOrder } from './LayoutGrip.jsx'

const links = {
  dashboard: { label: 'Dashboard', icon: LayoutDashboard },
  'customer-register': { label: 'Customer', icon: BookUser },
  tickets: { label: 'Ticket', icon: Tickets },
  amc: { label: 'AMC', icon: ClipboardCheck },
  quotation: { label: 'Quotation', icon: FileText },
  tasks: { label: 'Tasks', icon: ListChecks, team: true },
  calendar: { label: 'Calendar', icon: CalendarDays, team: true },
  'master-data': { label: 'Master Data', icon: Package },
}

export function useNavigationOrder() {
  return useLayoutOrder('navigation', Object.keys(links))
}

export default function Sidebar({ navigation, page, onNavigate, showTasks = false, children }) {
  const active = page === 'new-ticket' ? 'tickets' : page.split('/')[0]
  return (
    <div className="sidebar">
      <div className="brand">
        <span className="brand-logo">
          <img src={logo} alt="iTech SMART" width="127" height="48" />
        </span>
        {children}
      </div>

      <nav aria-label="Main">
        {navigation.order.map(route => {
          const { label, icon: Icon, team } = links[route]
          if (team && !showTasks) return null
          return (
            <div key={route} className="nav-item" data-layout-item={route}>
              <a
                href={'#' + route}
                aria-current={active === route ? 'page' : undefined}
                onClick={onNavigate}
              >
                <Icon size={20} aria-hidden="true" />
                {label}
              </a>
              <LayoutGrip label={label} onMove={navigation.move} />
            </div>
          )
        })}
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
