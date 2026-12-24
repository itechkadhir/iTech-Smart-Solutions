import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { watchForUpdates } from './appUpdate.js'
import './index.css'

const root = createRoot(document.getElementById('root'))

async function start() {
  if (location.hash.startsWith('#access=')) {
    const key = location.hash.slice('#access='.length)
    history.replaceState(null, '', location.pathname)
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'X-iTech-Link': key },
    })
    if (response.status !== 204) {
      root.render(<main role="alert">Unable to open iTech. Use the latest private link.</main>)
      return
    }
  }

  if (import.meta.env.PROD) watchForUpdates()
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

start().catch(() => {
  root.render(<main role="alert">Could not reach iTech. Reopen your private link to retry.</main>)
})
