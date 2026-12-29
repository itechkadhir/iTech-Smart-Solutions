import { useState } from 'react'
import { Check, Download, Eye, FileText, Printer } from 'lucide-react'
import './SavedTicketDocument.css'

const documentDate = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
})

export function SavedDocumentActions({ kind, busy, onView, onExport, onPrint }) {
  return (
    <div className="saved-doc-controls">
      <button type="button" disabled={busy} onClick={onView}>
        <Eye size={17} />View {kind}
      </button>
      <button type="button" disabled={busy} className="primary" onClick={onExport}>
        <Download size={17} />Export PDF
      </button>
      <button type="button" disabled={busy} onClick={onPrint}>
        <Printer size={17} />Print
      </button>
    </div>
  )
}

export default function SavedTicketDocument({ title, icon: Icon, number, date, signed, kind, filename, getPdf }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const created = Date.parse(date)

  async function output(action) {
    if (busy) return
    const viewer = action === 'export' ? null : window.open('', '_blank')
    if (action !== 'export' && !viewer) {
      setMessage('Allow pop-ups to view or print this ' + kind.toLowerCase() + ', or use Export PDF.')
      return
    }
    setMessage('')
    setBusy(true)
    try {
      const url = URL.createObjectURL(await getPdf(action === 'print'))
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      if (viewer) viewer.location.replace(url)
      else {
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        link.click()
      }
    } catch (reason) {
      viewer?.close()
      setMessage(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="saved-ticket-document" aria-label={title}>
      <div className="saved-doc-heading">
        <strong><Icon size={20} />{title}</strong>
        <span className="saved-doc-status" data-signed={Boolean(signed)}>
          {signed ? <><Check size={15} />Signed</> : 'Pending'}
        </span>
      </div>
      <div className="saved-doc-summary">
        <strong><FileText size={18} />{number}</strong>
        {Number.isFinite(created) && <time dateTime={date}>{documentDate.format(created)}</time>}
        <SavedDocumentActions
          kind={kind}
          busy={busy}
          onView={() => output('view')}
          onExport={() => output('export')}
          onPrint={() => output('print')}
        />
      </div>
      {message && <p role="alert">{message}</p>}
    </section>
  )
}
