import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'

const root = createRoot(document.getElementById('root'))

async function start() {
  if (['?terms=service', '?terms=warranty', '?terms=amc'].includes(location.search)) {
    const { default: TermsPage } = await import('./signing/TermsPage.jsx')
    root.render(<TermsPage warranty={location.search === '?terms=warranty'} amc={location.search === '?terms=amc'} />)
    return
  }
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

  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

start().catch(() => {
  root.render(<main role="alert">Could not reach iTech. Reopen your private link to retry.</main>)
})
