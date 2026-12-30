import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronDown, FileText, X } from 'lucide-react'
import { serviceReportTerms } from '../serviceReportTerms.js'
import { serviceTerms } from '../serviceTerms.js'
import { warrantyTerms } from '../warrantyTerms.js'
import { amcTerms } from '../amcTerms.js'
import './TermsPage.css'

// The terms tab has no customer data, staff session calls or signing token.
export default function TermsPage({ warranty = false, amc = false }) {
  const title = (amc ? 'AMC' : warranty ? 'Warranty' : 'Service') + ' Terms and Conditions'
  const terms = amc ? amcTerms : warranty ? warrantyTerms : location.hash === '#report' ? serviceReportTerms : serviceTerms
  const [active, setActive] = useState(0)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    document.title = 'iTech | ' + title
  }, [title])

  function close() {
    window.close()
    setClosing(true)
  }

  return (
    <main className="tickets signing-terms">
      <div className="terms-title">
        <FileText />
        <h1>{title}</h1>
        <button aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className="terms-company">
        iTech Smart Solutions India (P) Ltd.
        <span>{terms.length} clauses</span>
      </div>
      <ol>
        {terms.map(({ title, description }, i) => (
          <li key={i}>
            <button
              aria-expanded={i === active}
              aria-controls={'clause-' + i}
              onClick={() => setActive(i === active ? -1 : i)}
            >
              <span aria-hidden="true">{i + 1}</span>
              {title}
              <ChevronDown size={18} />
            </button>
            <p id={'clause-' + i} hidden={i !== active}>
              {description}
            </p>
          </li>
        ))}
      </ol>
      <div className="terms-back">
        <button onClick={close}>
          <ArrowLeft size={18} />
          Back to signing
        </button>
        {closing && <p role="status">Close this tab to return to the signing page.</p>}
      </div>
    </main>
  )
}
