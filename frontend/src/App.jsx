import { useEffect, useRef, useState } from 'react'
import { Menu, PanelLeft, X } from 'lucide-react'
import Sidebar from './Sidebar.jsx'
import ThemePicker from './ThemePicker.jsx'
import CustomerDirectory from './CustomerDirectory.jsx'
import { useRecords } from './useRecords.js'
import Dashboard from './Dashboard.jsx'
import ServiceTickets from './ServiceTickets.jsx'

function currentPage(hash = window.location.hash) {
  const route = hash.slice(1)
  const pages = ['dashboard', 'new-ticket', 'customer-register']
  return pages.includes(route) ? route : 'tickets'
}

function TicketPages({ page }) {
  const { records, save, loading, error, retry } = useRecords('/tickets')
  const dashboard = page === 'dashboard'
  const [ticketView, setTicketView] = useState({
    revision: 0,
    group: '',
  })

  function openGroup(label) {
    // Start a fresh search even when the same dashboard count is reopened.
    setTicketView((previous) => ({
      revision: previous.revision + 1,
      group: label,
    }))
    window.location.hash = 'tickets'
  }

  if (loading || error) {
    return (
      <div className="tickets">
        <h1>{dashboard ? 'Dashboard' : 'New Ticket'}</h1>
        {loading ? (
          <p role="status">Loading...</p>
        ) : (
          <div className="line panel" role="alert">
            {error}
            <button className="secondary" onClick={retry}>Retry</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div hidden={!dashboard}>
        <Dashboard
          tickets={records}
          onOpenGroup={openGroup}
        />
      </div>
      <div hidden={dashboard}>
        <ServiceTickets
          key={ticketView.revision}
          initialGroup={ticketView.group}
          active={page === 'tickets' || page === 'new-ticket'}
          creating={page === 'new-ticket'}
          tickets={records}
          save={save}
        />
      </div>
    </>
  )
}

export default function App() {
  const [page, setPage] = useState(currentPage)

  useEffect(() => {
    function navigate() {
      setPage(currentPage())
    }

    window.addEventListener('hashchange', navigate)
    window.addEventListener('popstate', navigate)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('popstate', navigate)
    }
  }, [])

  const register = page === 'customer-register'
  const dashboard = page === 'dashboard'
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [dashboard, register])
  const [collapsed, setCollapsed] = useState(false)
  const drawer = useRef(null)

  function selectPage(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    const hash = event.currentTarget.hash
    setPage(currentPage(hash))
    window.location.hash = hash
    closeMenu()
  }

  function closeMenu() {
    drawer.current.close()
  }

  return (
    <div className="app">
      <aside id="sidebar" className="desktop-sidebar" hidden={collapsed}>
        <Sidebar page={page} onNavigate={selectPage} />
      </aside>

      <dialog
        id="drawer"
        ref={drawer}
        aria-label="Navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu()
        }}
      >
        <Sidebar page={page} onNavigate={selectPage}>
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
          {register && <CustomerDirectory />}
          <div hidden={register}>
            <TicketPages page={page} />
          </div>
        </main>
      </div>
    </div>
  )
}

