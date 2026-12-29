import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Archive, Trash2 } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { useRead } from './useRecords.js'

const labels = {
  tickets: 'ticket',
  signatures: 'signature',
  approvals: 'approval',
  reports: 'service report',
  receipts: 'product receipt',
  challans: 'delivery challan',
  contracts: 'AMC contract',
  quotations: 'quotation',
}

function impactSummary(counts, ticket) {
  return Object.entries(labels)
    .filter(([key]) => counts[key] && !(ticket && key === 'tickets'))
    .map(([key, label]) => counts[key] + ' ' + label + (counts[key] === 1 ? '' : 's'))
    .join(', ')
}

export default function DeleteReview({ kind, path, onClose, onConfirm, children }) {
  const ticket = kind === 'ticket'
  const dialog = useRef(null)
  const descriptionId = useId()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const { data, error, retry } = useRead(path + '/delete-impact')
  const archive = data?.action === 'archive'
  const ready = Boolean((archive || data?.action === 'delete') && data.counts && data.impactVersion)
  const readError = error || (data !== undefined && !ready && 'Could not verify linked records.')
  const action = (archive ? 'Archive ' : 'Delete ') + kind
  const title = ready ? action + '?' : 'Check linked records'
  const Icon = archive ? Archive : Trash2
  const summary = ready && impactSummary(data.counts, ticket)

  useLayoutEffect(() => {
    const modal = dialog.current
    if (!modal) return
    modal.showModal()
    return () => modal.close()
  }, [])

  async function confirm() {
    if (!ready || saving) return
    setSaving(true)
    setSaveError('')
    try {
      await onConfirm({ action: data.action, impactVersion: data.impactVersion })
    } catch (err) {
      setSaveError(err.message)
      setSaving(false)
      // A document may have been signed while this dialog was open.
      retry()
    }
  }

  const body = (
    <>
      <p id={descriptionId} aria-live="polite">
        {ready ? children(archive) : readError || 'Checking linked records…'}
        {summary && <><br />Linked records include {summary}.</>}
      </p>
      {saveError && <p role="alert">{saveError}</p>}
      <div className={ticket ? 'actions' : 'customer-form-actions'}>
        <button type="button" data-initial-focus disabled={saving} onClick={onClose}>Cancel</button>
        {readError && <button type="button" onClick={retry}>Retry</button>}
        {ready && (
          <button type="button" className="confirm-delete" disabled={saving} onClick={confirm}>
            {ticket && <Icon size={16} aria-hidden="true" />} {action}
          </button>
        )}
      </div>
    </>
  )

  if (ticket) return (
    <dialog
      className="delete-ticket"
      ref={dialog}
      aria-labelledby="delete-title"
      aria-describedby={descriptionId}
      onCancel={event => saving ? event.preventDefault() : onClose()}
    >
      <h2 id="delete-title">{title}</h2>
      {body}
    </dialog>
  )
  return (
    <CustomerDialog
      title={title}
      icon={Icon}
      className="delete-customer"
      descriptionId={descriptionId}
      saving={saving}
      onClose={onClose}
    >
      <div className="delete-customer-body">{body}</div>
    </CustomerDialog>
  )
}
