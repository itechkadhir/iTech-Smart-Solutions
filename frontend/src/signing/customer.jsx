import { createRoot } from 'react-dom/client'
import '../index.css'
import '../tickets.css'
import SigningPage from './SigningPage.jsx'
import TermsPage from './TermsPage.jsx'
import { WarrantyLink } from '../WarrantyTerms.jsx'

const container = document.getElementById('root')
const instructions = container.firstElementChild
let root
let token = ''

async function submit(action, fields) {
  const response = await fetch('/sign/' + action, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, ...fields }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  if (action !== 'review' && action !== 'warranty/review') token = ''
  return data
}

// Never restore a customer's data or drawing from the back/forward cache.
function clearPage() {
  token = ''
  root?.unmount()
  root = null
  container.replaceChildren(instructions)
}

function openLink() {
  const fragment = location.hash.slice(1)
  clearPage()
  if (!fragment) return

  // Remove the token from history without sending it in the request URL.
  history.replaceState(null, '', location.pathname)
  const saved = fragment.startsWith('approval.')
  const agreement = fragment.startsWith('ticket.')
  if (/^warranty\.[\w-]{1,512}\.[\w-]{43}$/.test(fragment)) {
    token = fragment.slice('warranty.'.length)
    root = createRoot(container)
    root.render(<WarrantyLink submit={(action, fields) => submit('warranty/' + action, fields)} />)
    return
  }
  const value = agreement ? fragment.slice('ticket.'.length) : fragment
  if (!/^(?:(?:approval|report)\.)?[\w-]{43}$/.test(value)) return
  token = value
  root = createRoot(container)
  root.render(<SigningPage submit={submit} agreement={agreement || saved} savedTicket={saved} />)
}

if (['?terms=service', '?terms=warranty', '?terms=amc'].includes(location.search)) {
  createRoot(container).render(<TermsPage warranty={location.search === '?terms=warranty'} amc={location.search === '?terms=amc'} />)
} else {
  window.addEventListener('pagehide', clearPage)
  // A mail app can reuse a tab and navigate only to a new URL fragment.
  window.addEventListener('hashchange', openLink)
  openLink()
}
