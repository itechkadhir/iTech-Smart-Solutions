import { useEffect } from 'react'
import { ReceiptText } from 'lucide-react'
import { useRead } from './useRecords.js'
import { savedDocumentPdf } from './savedDocumentPdf.js'
import SavedTicketDocument from './SavedTicketDocument.jsx'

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

  return (
    <SavedTicketDocument
      title="Saved product receipt"
      icon={ReceiptText}
      number={receipt.number}
      date={receipt.createdAt}
      signed={receipt.customerInk && receipt.engineerInk}
      kind="Receipt"
      filename={receipt.number.replace(/[^\w.-]+/g, '-') + '.pdf'}
      getPdf={print => savedDocumentPdf(path, { revision: data.revision, label: 'receipt', refresh, print })}
    />
  )
}
