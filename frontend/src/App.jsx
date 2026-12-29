import { useEffect, useRef, useState } from 'react'
import { Menu, PanelLeft, X } from 'lucide-react'
// Load shared styles in the same order regardless of the active module.
import './RecordTools.css'
import './DirectorySearch.css'
import './NewTicket.css'
import './TicketCreate.css'
import './TicketHistory.css'
import ProductMaster from './ProductMaster.jsx'
import Quotation from './Quotation.jsx'
import Sidebar, { useNavigationOrder } from './Sidebar.jsx'
import ThemePicker from './ThemePicker.jsx'
import CustomerDirectory from './CustomerDirectory.jsx'
import { useRead, useTicketSave } from './useRecords.js'
import { useDashboardDay } from './useDashboardDay.js'
import Dashboard from './Dashboard.jsx'
import ServiceTickets from './ServiceTickets.jsx'
import AmcHistory from './AmcHistory.jsx'
import { Feature, featureRoute, useFeature } from './tc/Feature.jsx'

function currentPage(hash = window.location.hash) {
  const route = hash.slice(1)
  if (featureRoute(route)) return route
  const pages = ['dashboard', 'new-ticket', 'customer-register', 'master-data', 'quotation', 'amc']
  return pages.includes(route) ? route : 'tickets'
}

function TicketPages({ page, visible, revision, onTicketsChanged, policy, revoke }) {
  const dashboard = page === 'dashboard'
  const save = useTicketSave(onTicketsChanged)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { data, error, retry, refresh } = useRead('/tickets?view=dashboard&recent=4&zone=' + encodeURIComponent(zone), {
    enabled: dashboard,
    revision,
  })
  useDashboardDay(dashboard, zone, refresh)
  // Keep the chosen range while a failed midnight read shows the Retry screen.
  const [completion, setCompletion] = useState({})
  const [ticketView, setTicketView] = useState({
    revision: 0,
    group: '',
  })

  function openGroup(label, action = null) {
    // Start a fresh search even when the same dashboard count is reopened.
    setTicketView((previous) => ({
      revision: previous.revision + 1,
      group: label,
      action,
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
            completion={completion}
            setCompletion={setCompletion}
            tickets={(data.summary ?? data).map(row => ({ ...row, date: new Date(row.date) }))}
            recent={data.recent}
            policy={dashboard ? policy : null}
            revoke={revoke}
            onOpenGroup={openGroup}
          />
        )}
      </div>
      <div hidden={dashboard}>
        <ServiceTickets
          key={ticketView.revision}
          initialGroup={ticketView.group}
          initialAction={ticketView.action}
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
  const { policy, revoke, suspended } = useFeature(featureRoute(route))
  const showTasks = policy?.enabled === true
  const checkingFeature = featureRoute(route) && policy === undefined
  const page = !showTasks && featureRoute(route) ? 'tickets' : route
  const activeFeature = featureRoute(page)

  useEffect(() => {
    function navigate() {
      if (!window.dispatchEvent(new Event('itech:navigate', { cancelable: true }))) return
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
  const quotation = page === 'quotation'
  const amc = page === 'amc'
  const showTickets = !amc && !master && !register && !quotation && !activeFeature && !checkingFeature
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [dashboard, register, master, quotation, amc])
  const navigation = useNavigationOrder()
  const [collapsed, setCollapsed] = useState(false)
  const drawer = useRef(null)

  function selectPage(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    const hash = event.currentTarget.hash
    // While a task save is in flight, let the board finish before unmounting it.
    if (activeFeature && !window.dispatchEvent(new CustomEvent('itech:navigate', {
      cancelable: true, detail: { hash },
    }))) {
      closeMenu()
      return
    }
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
          {amc && <AmcHistory onSaved={ticketsChanged} />}
          <Quotation active={quotation} />
          {activeFeature && (
            <Feature
              key={policy.binding}
              page={page}
              policy={policy}
              revoke={revoke}
              suspended={suspended}
            />
          )}
          <div className="ticket-pages" hidden={!showTickets}>
            <TicketPages
              policy={suspended ? null : policy}
              revoke={revoke}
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
