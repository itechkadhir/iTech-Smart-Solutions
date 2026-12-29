import { useEffect, useState } from 'react'
import { Check, Download, Eye, FileText, Printer, ReceiptText } from 'lucide-react'
import { useRead } from './useRecords.js'
import './SavedProductReceipt.css'

const receiptDate = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
})

async function printCopy(blob) {
  // Use the same print action as quotations, only on a temporary copy.
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false })
  pdf.catalog.set(pdf.context.obj('OpenAction'), pdf.context.obj({ S: 'Named', N: 'Print' }))
  return new Blob([await pdf.save({ useObjectStreams: false })], { type: 'application/pdf' })
}

export default function SavedProductReceipt({ ticketId }) {
  const path = '/tickets/' + encodeURIComponent(ticketId) + '/receipt'
  const { data, error, retry, refresh } = useRead(path)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const receipt = data?.receipt

  useEffect(() => {
    if (!data?.pendingUntil) return
    const timer = setTimeout(refresh, 5000)
    return () => clearTimeout(timer)
  }, [data, refresh])

  if (error) return (
    <div className="line" role="alert">
      Could not load the saved product receipt. <button type="button" onClick={retry}>Retry</button>
    </div>
  )
  if (!receipt?.number) return null
  const signed = receipt.customerInk && receipt.engineerInk
  const created = Date.parse(receipt.createdAt)

  async function output(action) {
    if (busy) return
    const viewer = action === 'export' ? null : window.open('', '_blank')
    if (action !== 'export' && !viewer) {
      setMessage('Allow pop-ups to view or print this receipt, or use Export PDF.')
      return
    }
    setMessage('')
    setBusy(true)
    try {
      const response = await fetch('/api' + path + '/pdf?revision=' + encodeURIComponent(data.revision))
      if (response.status === 409) {
        refresh()
        throw new Error('The receipt changed. Check the updated receipt and try again.')
      }
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
        throw new Error('Could not load the receipt PDF. Please try again.')
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(action === 'print' ? await printCopy(blob) : blob)
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      if (viewer) viewer.location.replace(url)
      else {
        const link = document.createElement('a')
        link.href = url
        link.download = receipt.number.replace(/[^\w.-]+/g, '-') + '.pdf'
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
    <section className="saved-product-receipt" aria-label="Saved product receipt">
      <div className="receipt-heading">
        <strong><ReceiptText size={20} />Saved product receipt</strong>
        <span className="receipt-status" data-signed={Boolean(signed)}>
          {signed ? <><Check size={15} />Signed</> : 'Pending'}
        </span>
      </div>
      <div className="receipt-summary">
        <strong><FileText size={18} />{receipt.number}</strong>
        {Number.isFinite(created) && <time dateTime={receipt.createdAt}>{receiptDate.format(created)}</time>}
        <div className="receipt-controls">
          <button type="button" disabled={busy} onClick={() => output('view')}>
            <Eye size={17} />View Receipt
          </button>
          <button type="button" disabled={busy} className="primary" onClick={() => output('export')}>
            <Download size={17} />Export PDF
          </button>
          <button type="button" disabled={busy} onClick={() => output('print')}>
            <Printer size={17} />Print
          </button>
        </div>
      </div>
      {message && <p role="alert">{message}</p>}
    </section>
  )
}
