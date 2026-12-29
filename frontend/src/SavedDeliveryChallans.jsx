import { Truck } from 'lucide-react'
import { useRead } from './useRecords.js'
import { savedDocumentPdf } from './savedDocumentPdf.js'
import SavedTicketDocument from './SavedTicketDocument.jsx'

export default function SavedDeliveryChallans({ ticketId }) {
  const path = '/tickets/' + encodeURIComponent(ticketId) + '/challan'
  const { data, error, retry, refresh } = useRead(path)
  if (error) return (
    <div className="line" role="alert">
      Could not load the saved delivery challan. <button type="button" onClick={retry}>Retry</button>
    </div>
  )
  if (!data) return null

  // Projects return one revision per delivery. Other tickets return a single challan or an unsaved draft.
  const { challan, rows } = data
  if (!rows && !challan?.number) return null
  const deliveries = rows ?? [{
    number: challan.number,
    date: challan.date,
    revision: data.revision,
    status: challan.receiverInk && challan.deliveryInk ? 'Signed' : 'Pending',
  }]

  return deliveries.map(({ key, number, date, revision, status }) => (
    <SavedTicketDocument
      key={key ?? number}
      title="Saved delivery challan"
      icon={Truck}
      number={number}
      date={date}
      signed={status === 'Signed'}
      kind="Challan"
      filename={number.replace(/[^\w.-]+/g, '-') + '.pdf'}
      getPdf={print => savedDocumentPdf(path, { revision, key, label: 'challan', refresh, print })}
    />
  ))
}
