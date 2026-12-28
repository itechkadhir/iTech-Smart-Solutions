import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Database,
  Eye,
  FileText,
  Info,
  Mail,
  Package,
  PenLine,
  ShieldCheck,
  Ticket,
  UserRound,
} from 'lucide-react'
import SignaturePad from './signing/SignaturePad.jsx'
import { warrantyTerms, warrantyVersion } from './warrantyTerms.js'
import './WarrantyTerms.css'

export const warrantyTitle = 'Warranty Terms & Conditions'

function Products({ receipt }) {
  const date =
    receipt.invoiceDate &&
    new Date(receipt.invoiceDate).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    })
  return (
    <section>
      <h3>
        <Package />
        Product Receipt Note
      </h3>
      {receipt.items.map((item, i) => (
        <dl key={i}>
          {[
            [
              'Product' + (receipt.items.length > 1 ? ' ' + (i + 1) : ''),
              item.product || item.description,
            ],
            ['Brand', item.brand],
            ['Model number', item.model],
            ['Serial number', item.serial],
            ['Invoice date', date],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value || '—'}</dd>
            </div>
          ))}
          <details>
            <summary>Handover details</summary>
            {[
              ['Description', item.description],
              ['Problem', item.problem],
              ['Accessories', item.accessories],
              ['Condition', item.condition],
              ['Engineer', receipt.engineer],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || '—'}</dd>
              </div>
            ))}
          </details>
        </dl>
      ))}
    </section>
  )
}

function Clauses({ remote }) {
  const [active, setActive] = useState(0)
  return (
    <section className="warranty-clauses">
      <div className="warranty-heading">
        <FileText />
        <div>
          <h3>
            Warranty Product Terms <span>{warrantyTerms.length} clauses</span>
          </h3>
          iTech Smart Solutions India (P) Ltd.
        </div>
        <a
          href={remote ? '/sign/warranty-terms.pdf' : '/api/warranty-terms'}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Eye size={18} /> View PDF
        </a>
      </div>
      <div className="warranty-list">
        {warrantyTerms.map(({ title, description }, i) => (
          <div key={title}>
            <button
              type="button"
              aria-expanded={active === i}
              onClick={() => setActive(active === i ? -1 : i)}
            >
              <span>{i + 1}</span>
              {title}
              <ChevronDown size={18} />
            </button>
            {active === i && <p>{description}</p>}
          </div>
        ))}
      </div>
    </section>
  )
}

export default function WarrantyTerms({ receipt, submit, busy, error, close, pendingUntil }) {
  const { customer, number, ticketId, customerInk } = receipt
  const remote = !close
  const [name, setName] = useState(customerInk?.name || customer.contact || customer.name)
  const [consent, setConsent] = useState(Boolean(customerInk))
  const [drawing, setDrawing] = useState(false)
  const strokes = useRef([])
  const pad = useRef(null)
  useEffect(() => {
    if (drawing) pad.current.scrollIntoView({ block: 'nearest' })
  }, [drawing])
  const initials = customer.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
  const ready = !busy && consent && name.trim()
  return (
    <div className="warranty-body">
      <div className="warranty-summary">
        <span>{initials}</span>
        {customer.name}
        <strong>
          <Ticket size={19} />
          {ticketId}
        </strong>
        <strong>{number}</strong>
        <b>Warranty</b>
      </div>
      <div className="warranty-columns">
        <div className="warranty-left">
          <Products receipt={receipt} />
          <section className="warranty-backup">
            <Database />
            <div>
              <h3>Back up your data</h3>
              Please back up your data before service. Your device may be erased, formatted or reset.
            </div>
          </section>
          <section className="warranty-ack">
            <h3>
              <PenLine />
              Customer acknowledgement
            </h3>
            <label>
              <input
                type="checkbox"
                disabled={busy || !!customerInk}
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              I have read and understood the warranty terms and conditions.
            </label>
            <label>
              Customer name
              <input
                type="text"
                maxLength={255}
                value={name}
                disabled={busy || !!customerInk}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {drawing ? (
              <div ref={pad}>
                <SignaturePad strokes={strokes} disabled={busy} />
              </div>
            ) : (
              <div className="warranty-status">
                <UserRound size={19} />
                Customer signature
                <span>{customerInk ? 'Signed' : pendingUntil ? 'Email sent' : 'Pending'}</span>
              </div>
            )}
          </section>
        </div>
        <Clauses remote={remote} />
      </div>
      <div className="warranty-footer">
        {error && <div role="alert">{error}</div>}
        <div>
          <Info size={19} />
          The signed receipt will include all {warrantyTerms.length} warranty clauses.
        </div>
        {close && (
          <button disabled={busy} onClick={close}>
            Back to receipt
          </button>
        )}
        {!customerInk && (
          <>
            {close && !drawing && !pendingUntil && (
              <button disabled={busy || !customer.email} onClick={() => submit({ action: 'invite' })}>
                <Mail size={18} />
                Send Email
              </button>
            )}
            <button
              className="primary"
              disabled={!ready}
              onClick={() =>
                drawing
                  ? submit({
                      action: 'sign',
                      role: 'customer',
                      name,
                      consent,
                      strokes: strokes.current,
                      warrantyVersion,
                    })
                  : setDrawing(true)
              }
            >
              <PenLine size={18} />
              {drawing ? 'Confirm signature' : 'Sign on Device'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export function WarrantyLink({ submit }) {
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [signed, setSigned] = useState(false)
  useEffect(() => {
    document.title = 'iTech | ' + warrantyTitle
    submit('review')
      .then((result) => {
        if (result.warrantyVersion !== warrantyVersion)
          throw Error('The terms have changed. Please request a new link.')
        setReceipt(result)
      })
      .catch((reason) => setError(reason.message))
  }, [submit])
  async function sign({ name, consent, strokes, warrantyVersion }) {
    setBusy(true)
    setError('')
    try {
      await submit('sign', { name, consent, strokes, warrantyVersion })
      setSigned(true)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="tickets warranty-remote">
      <h2>
        <ShieldCheck />
        {warrantyTitle}
      </h2>
      {signed || !receipt ? (
        <section role="status">
          {signed
            ? 'Thank you. Your signed warranty acknowledgement has been saved.'
            : error || 'Opening warranty terms…'}
        </section>
      ) : (
        <WarrantyTerms receipt={receipt} submit={sign} error={error} busy={busy} />
      )}
    </main>
  )
}
