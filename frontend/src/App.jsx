import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Menu, PanelLeft, X } from 'lucide-react'
import ProductMaster from './ProductMaster.jsx'
import Sidebar, { useNavigationOrder } from './Sidebar.jsx'
import ThemePicker from './ThemePicker.jsx'
import CustomerDirectory from './CustomerDirectory.jsx'
import { useRead, useTicketSave } from './useRecords.js'
import Dashboard from './Dashboard.jsx'
import ServiceTickets from './ServiceTickets.jsx'
import { Feature, featureRoute, useFeature } from './tc/Feature.jsx'

const Quotations = lazy(() => import('./Quotations.jsx'))

function currentPage(hash = window.location.hash) {
  const route = hash.slice(1)
  if (featureRoute(route)) return route
  const pages = ['dashboard', 'new-ticket', 'customer-register', 'master-data', 'quotations']
  return pages.includes(route) ? route : 'tickets'
}

function TicketPages({ page, visible, revision, onTicketsChanged }) {
  const dashboard = page === 'dashboard'
  const save = useTicketSave(onTicketsChanged)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { data, error, retry } = useRead('/tickets?view=dashboard&zone=' + encodeURIComponent(zone), {
    enabled: dashboard,
    revision,
  })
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

  return (
    <>
      {dashboard && !data && (
        <div className="tickets">
          <h1>Dashboard</h1>
          {!error ? (
            <p role="status">Loading...</p>
          ) : (
            <div className="line panel" role="alert">
              {error}
              <button className="secondary" onClick={retry}>Retry</button>
            </div>
          )}
        </div>
      )}
      <div hidden={!dashboard}>
        {data && (
          <Dashboard
            tickets={data.map(row => ({ ...row, date: new Date(row.date) }))}
            onOpenGroup={openGroup}
          />
        )}
      </div>
      <div hidden={dashboard}>
        <ServiceTickets
          key={ticketView.revision}
          initialGroup={ticketView.group}
          active={visible && !dashboard}
          creating={page === 'new-ticket'}
          revision={revision}
          save={save}
        />
      </div>
    </>
  )
}

export default function App() {
  const [route, setPage] = useState(currentPage)
  const [revision, setRevision] = useState(0)
  const ticketsChanged = () => setRevision(n => n + 1)
  const { policy, revoke, suspended } = useFeature()
  const showTasks = policy?.enabled === true
  const checkingFeature = featureRoute(route) && policy === undefined
  const page = !showTasks && featureRoute(route) ? 'tickets' : route
  const activeFeature = featureRoute(page)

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
  const master = page === 'master-data'
  const quotations = page === 'quotations'
  const showTickets = !quotations && !master && !register && !activeFeature && !checkingFeature
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [dashboard, register, master, quotations])
  const navigation = useNavigationOrder()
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
        <Sidebar navigation={navigation} page={page} onNavigate={selectPage} showTasks={showTasks} />
      </aside>

      <dialog
        id="drawer"
        ref={drawer}
        aria-label="Navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu()
        }}
      >
        <Sidebar navigation={navigation} page={page} onNavigate={selectPage} showTasks={showTasks}>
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
          {register && <CustomerDirectory onDeleted={ticketsChanged} />}
          {master && <ProductMaster />}
          {quotations && (
            <Suspense fallback={<p role="status">Loading quotations…</p>}>
              <Quotations />
            </Suspense>
          )}
          {activeFeature && (
            <Feature
              key={policy.binding}
              page={page}
              policy={policy}
              revoke={revoke}
              suspended={suspended}
            />
          )}
          <div hidden={!showTickets}>
            <TicketPages
              page={page}
              visible={showTickets}
              revision={revision}
              onTicketsChanged={ticketsChanged}
            />
          </div>
        </main>
      </div>
    </div>
  )
}
