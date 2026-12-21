import { createRoot } from 'react-dom/client'
import '../index.css'
import '../tickets.css'
import SigningPage from './SigningPage.jsx'

// Fragments never travel in HTTP URLs. Remove this one from the current history entry.
let token = location.hash.slice(1)
history.replaceState(null, '', location.pathname)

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
  if (action !== 'review') token = ''
  return data
}

// Do not restore a reviewed report or an unfinished drawing from back/forward cache.
const root = createRoot(document.getElementById('root'))
window.addEventListener(
  'pagehide',
  () => {
    token = ''
    root.unmount()
  },
  { once: true },
)
root.render(<SigningPage submit={submit} />)
