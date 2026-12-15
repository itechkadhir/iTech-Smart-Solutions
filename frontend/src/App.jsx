import { useEffect, useRef, useState } from 'react'
import { Menu, PanelLeft, X } from 'lucide-react'
import Sidebar from './Sidebar.jsx'
import ThemePicker from './ThemePicker.jsx'
import ServiceTickets from './ServiceTickets.jsx'

function currentPage() {
  const route = window.location.hash.slice(1)
  return ['dashboard', 'new-ticket'].includes(route) ? route : 'tickets'
}

export default function App() {
  const [page, setPage] = useState(currentPage)

  useEffect(() => {
    function navigate() {
      setPage(currentPage())
    }

    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  const dashboard = page === 'dashboard'
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [dashboard])
  const [collapsed, setCollapsed] = useState(false)
  const drawer = useRef(null)

  function closeMenu() {
    drawer.current.close()
  }

  return (
    <div className="app">
      <aside id="sidebar" className="desktop-sidebar" hidden={collapsed}>
        <Sidebar page={page} />
      </aside>

      <dialog
        id="drawer"
        ref={drawer}
        aria-label="Navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu()
        }}
      >
        <Sidebar page={page} onClose={closeMenu}>
          <button aria-label="Close menu" onClick={closeMenu}>
            <X size={22} />
          </button>
        </Sidebar>
      </dialog>

      <div className="workspace">
        <header>
          <button
            className="desktop-toggle"
            aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
            aria-controls="sidebar"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={21} />
          </button>
          <button
            className="mobile-toggle"
            aria-label="Open menu"
            aria-controls="drawer"
            aria-haspopup="dialog"
            onClick={() => drawer.current.showModal()}
          >
            <Menu size={23} />
          </button>
          <span>iTech Smart Solutions India ( P ) Ltd.</span>
          <ThemePicker />
        </header>

        <main>
          {page === 'dashboard' && <h1>Dashboard</h1>}
          <div hidden={page === 'dashboard'}>
            <ServiceTickets creating={page === 'new-ticket'} />
          </div>
        </main>
      </div>
    </div>
  )
}

