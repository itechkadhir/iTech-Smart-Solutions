import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { PenLine } from 'lucide-react'
import CustomerDialog from '../CustomerDialog.jsx'
import './SignatureSection.css'

const SigningPage = lazy(() => import('./SigningPage.jsx'))

export default function DeviceReview({ review, onSubmit, close }) {
  const ticket = Boolean(review.summary)
  return createPortal(
    <div className="tickets" onCancel={(event) => event.stopPropagation()}>
      <CustomerDialog
        className="device-review"
        title="Customer E-Signature"
        icon={PenLine}
        onClose={close}
      >
        <div tabIndex={-1} data-initial-focus>
          <Suspense fallback={<p>{ticket ? 'Opening ticket…' : 'Opening report…'}</p>}>
            <SigningPage initialData={review} agreement={ticket} submit={onSubmit} />
          </Suspense>
        </div>
      </CustomerDialog>
    </div>,
    document.body,
  )
}
