import { useEffect } from 'react'
import { ReceiptText } from 'lucide-react'
import { useRead } from './useRecords.js'
import SavedTicketDocument from './SavedTicketDocument.jsx'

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

  async function getPdf(print) {
    const response = await fetch('/api' + path + '/pdf?revision=' + encodeURIComponent(data.revision))
    if (response.status === 409) {
      refresh()
      throw new Error('The receipt changed. Check the updated receipt and try again.')
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
      throw new Error('Could not load the receipt PDF. Please try again.')
    }
    const blob = await response.blob()
    return print ? printCopy(blob) : blob
  }

  return (
    <SavedTicketDocument
      title="Saved product receipt"
      icon={ReceiptText}
      number={receipt.number}
      date={receipt.createdAt}
      signed={receipt.customerInk && receipt.engineerInk}
      kind="Receipt"
      filename={receipt.number.replace(/[^\w.-]+/g, '-') + '.pdf'}
      getPdf={getPdf}
    />
  )
}
